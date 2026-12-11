//! Proveedor de archivos en la nube de pruebas (API de archivos en la nube de Windows, la que usa OneDrive): registra una carpeta como raíz
//! de sincronización y crea marcadores de posición reales sin hidratar. Lo usan tests/cloud_placeholders.rs y el ejemplo cloud_provider.
#![cfg(windows)]
use std::path::Path;
use std::sync::atomic::{AtomicUsize, Ordering};
use windows::core::{HRESULT, PCWSTR};
use windows::Win32::Foundation::NTSTATUS;
use windows::Win32::Storage::CloudFilters::*;
use windows::Win32::Storage::FileSystem::FILE_BASIC_INFO;

/// Cuántas veces Windows pidió descargar contenido al «proveedor» (sin descarga real no hay hidratación).
pub static FETCHES: AtomicUsize = AtomicUsize::new(0);

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

/// El proveedor: cuando Windows pide los datos de un marcador, entrega el contenido real del PDF.
unsafe extern "system" fn fetch_data(info: *const CF_CALLBACK_INFO, params: *const CF_CALLBACK_PARAMETERS) {
    FETCHES.fetch_add(1, Ordering::SeqCst);
    let info = &*info;
    let fetch = (*params).Anonymous.FetchData;
    let data: &Vec<u8> = &*(info.CallbackContext as *const Vec<u8>);
    let off = fetch.RequiredFileOffset as usize;
    let len = (fetch.RequiredLength as usize).min(data.len().saturating_sub(off));
    let op = CF_OPERATION_INFO {
        StructSize: std::mem::size_of::<CF_OPERATION_INFO>() as u32,
        Type: CF_OPERATION_TYPE_TRANSFER_DATA,
        ConnectionKey: info.ConnectionKey,
        TransferKey: info.TransferKey,
        ..Default::default()
    };
    let mut p = CF_OPERATION_PARAMETERS { ParamSize: std::mem::size_of::<CF_OPERATION_PARAMETERS>() as u32, ..Default::default() };
    p.Anonymous.TransferData = CF_OPERATION_PARAMETERS_0_0 {
        Flags: CF_OPERATION_TRANSFER_DATA_FLAG_NONE,
        CompletionStatus: NTSTATUS(0),
        Buffer: data[off..].as_ptr().cast(),
        Offset: off as i64,
        Length: len as i64,
    };
    let _ = CfExecute(&op, &mut p);
}

pub struct SyncRoot {
    dir: std::path::PathBuf,
    key: CF_CONNECTION_KEY,
}
impl Drop for SyncRoot {
    fn drop(&mut self) {
        unsafe {
            let _ = CfDisconnectSyncRoot(self.key);
            let _ = CfUnregisterSyncRoot(PCWSTR(wide(&self.dir.to_string_lossy()).as_ptr()));
        }
    }
}

/// Registra `dir` como raíz de sincronización y crea en ella un marcador de posición sin hidratar por cada nombre.
pub fn provider(dir: &Path, names: &[&str], content: &'static Vec<u8>) -> SyncRoot {
    unsafe {
        let root = wide(&dir.to_string_lossy());
        let (pname, pver) = (wide("Vali pruebas"), wide("1.0"));
        let ident = b"vali-test";
        let reg = CF_SYNC_REGISTRATION {
            StructSize: std::mem::size_of::<CF_SYNC_REGISTRATION>() as u32,
            ProviderName: PCWSTR(pname.as_ptr()),
            ProviderVersion: PCWSTR(pver.as_ptr()),
            SyncRootIdentity: ident.as_ptr().cast(),
            SyncRootIdentityLength: ident.len() as u32,
            ..Default::default()
        };
        let pol = CF_SYNC_POLICIES {
            StructSize: std::mem::size_of::<CF_SYNC_POLICIES>() as u32,
            Hydration: CF_HYDRATION_POLICY { Primary: CF_HYDRATION_POLICY_FULL, Modifier: Default::default() },
            Population: CF_POPULATION_POLICY { Primary: CF_POPULATION_POLICY_FULL, Modifier: Default::default() },
            InSync: CF_INSYNC_POLICY_NONE,
            HardLink: CF_HARDLINK_POLICY_NONE,
            PlaceholderManagement: CF_PLACEHOLDER_MANAGEMENT_POLICY_DEFAULT,
        };
        CfRegisterSyncRoot(PCWSTR(root.as_ptr()), &reg, &pol, CF_REGISTER_FLAG_NONE).expect("CfRegisterSyncRoot");
        let table = [
            CF_CALLBACK_REGISTRATION { Type: CF_CALLBACK_TYPE_FETCH_DATA, Callback: Some(fetch_data) },
            CF_CALLBACK_REGISTRATION { Type: CF_CALLBACK_TYPE_NONE, Callback: None },
        ];
        let key = CfConnectSyncRoot(PCWSTR(root.as_ptr()), table.as_ptr(), Some((content as *const Vec<u8>).cast()), CF_CONNECT_FLAG_NONE)
            .expect("CfConnectSyncRoot");
        let wnames: Vec<Vec<u16>> = names.iter().map(|n| wide(n)).collect();
        let mut infos: Vec<CF_PLACEHOLDER_CREATE_INFO> = wnames
            .iter()
            .map(|w| CF_PLACEHOLDER_CREATE_INFO {
                RelativeFileName: PCWSTR(w.as_ptr()),
                FsMetadata: CF_FS_METADATA { BasicInfo: FILE_BASIC_INFO { FileAttributes: 0x80, ..Default::default() }, FileSize: content.len() as i64 },
                FileIdentity: ident.as_ptr().cast(),
                FileIdentityLength: ident.len() as u32,
                Flags: CF_PLACEHOLDER_CREATE_FLAG_MARK_IN_SYNC,
                Result: HRESULT(0),
                CreateUsn: 0,
            })
            .collect();
        CfCreatePlaceholders(PCWSTR(root.as_ptr()), &mut infos, CF_CREATE_FLAG_NONE, None).expect("CfCreatePlaceholders");
        SyncRoot { dir: dir.to_path_buf(), key }
    }
}

