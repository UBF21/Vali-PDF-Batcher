use crate::models::DocInfo;
use serde::{Deserialize, Serialize};
use std::cmp::Ordering;
use std::iter::Peekable;
use std::str::Chars;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum OrderKey {
    Natural,
    Name,
    Modified,
    Created,
    Size,
    Pages,
    /// El orden que la persona dio a mano: no se reordena.
    Manual,
}

/// Una pieza de la clave natural: un carácter ya en minúscula o un bloque de dígitos (su primer dígito tal cual y el número sin ceros
/// a la izquierda).
#[derive(Clone, Debug)]
enum Piece {
    Char(char),
    Num { lead: char, digits: String },
}

impl Ord for Piece {
    fn cmp(&self, other: &Self) -> Ordering {
        match (self, other) {
            (Piece::Char(a), Piece::Char(b)) => a.cmp(b),
            // Dos números: por cantidad de cifras significativas y después cifra a cifra («007» = «7»).
            (Piece::Num { digits: a, .. }, Piece::Num { digits: b, .. }) => a.len().cmp(&b.len()).then_with(|| a.cmp(b)),
            // Un número frente a un carácter se compara por su primer dígito, como carácter (nunca empatan: el carácter no es dígito).
            (Piece::Char(a), Piece::Num { lead, .. }) => a.cmp(lead),
            (Piece::Num { lead, .. }, Piece::Char(b)) => lead.cmp(b),
        }
    }
}

impl PartialOrd for Piece {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

impl PartialEq for Piece {
    fn eq(&self, other: &Self) -> bool {
        self.cmp(other) == Ordering::Equal
    }
}

impl Eq for Piece {}

fn take_digits(it: &mut Peekable<Chars>) -> String {
    let mut s = String::new();
    while let Some(c) = it.peek().copied().filter(char::is_ascii_digit) {
        s.push(c);
        it.next();
    }
    s
}

/// Clave del orden «natural», calculada UNA vez por nombre: ordenar compara claves ya hechas en vez de recorrer y pasar a minúscula los
/// dos nombres en cada comparación (con 1000 facturas eso eran ≈ 17 ms en depuración; spec §12.8).
fn natural_key(s: &str) -> Vec<Piece> {
    let mut it = s.chars().peekable();
    let mut key = Vec::with_capacity(s.len());
    while let Some(c) = it.peek().copied() {
        if c.is_ascii_digit() {
            let run = take_digits(&mut it);
            key.push(Piece::Num { lead: c, digits: run.trim_start_matches('0').to_owned() });
        } else {
            key.push(Piece::Char(c.to_lowercase().next().unwrap_or(c)));
            it.next();
        }
    }
    key
}

/// Orden «natural»: los bloques de dígitos se comparan como números y las letras sin distinguir mayúsculas.
pub fn natural_cmp(a: &str, b: &str) -> Ordering {
    natural_key(a).cmp(&natural_key(b))
}

/// Orden estable por una clave calculada una vez por documento; al revés con `Reverse`, que conserva el orden de los empates igual
/// que invertir la comparación.
fn sort_cached<K: Ord>(docs: &mut [DocInfo], descending: bool, key: impl Fn(&DocInfo) -> K) {
    if descending {
        docs.sort_by_cached_key(|d| std::cmp::Reverse(key(d)));
    } else {
        docs.sort_by_cached_key(key);
    }
}

pub fn sort_docs(docs: &mut [DocInfo], key: OrderKey, descending: bool) {
    match key {
        OrderKey::Natural => sort_cached(docs, descending, |d| natural_key(&d.name)),
        OrderKey::Name => sort_cached(docs, descending, |d| d.name.to_lowercase()),
        OrderKey::Modified => sort_cached(docs, descending, |d| d.modified),
        OrderKey::Created => sort_cached(docs, descending, |d| d.created),
        OrderKey::Size => sort_cached(docs, descending, |d| d.size),
        OrderKey::Pages => sort_cached(docs, descending, |d| d.effective_pages().unwrap_or(0)),
        OrderKey::Manual => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::DocStatus;

    fn d(name: &str, size: u64, pages: u32, modified: i64) -> DocInfo {
        DocInfo {
            path: name.into(),
            name: name.into(),
            size,
            pages: Some(pages),
            status: DocStatus::Ok,
            modified,
            created: 0,
            read_only: false,
            piece: None,
            omit_pages: Vec::new(),
            features: Default::default(),
        }
    }

    fn names(v: &[DocInfo]) -> Vec<&str> {
        v.iter().map(|d| d.name.as_str()).collect()
    }

    #[test]
    fn natural_puts_2_before_10() {
        assert_eq!(natural_cmp("doc2.pdf", "doc10.pdf"), Ordering::Less);
        assert_eq!(natural_cmp("doc10.pdf", "doc2.pdf"), Ordering::Greater);
    }

    #[test]
    fn natural_ignores_case_and_leading_zeros() {
        assert_eq!(natural_cmp("A1.pdf", "a1.pdf"), Ordering::Equal);
        assert_eq!(natural_cmp("f007.pdf", "f12.pdf"), Ordering::Less);
    }

    #[test]
    fn sorts_by_creation_date_independently_of_modification() {
        let mk = |name: &str, created: i64, modified: i64| DocInfo { created, ..d(name, 1, 1, modified) };
        let mut v = vec![mk("a.pdf", 30, 1), mk("b.pdf", 10, 3), mk("c.pdf", 20, 2)];
        sort_docs(&mut v, OrderKey::Created, false);
        assert_eq!(names(&v), vec!["b.pdf", "c.pdf", "a.pdf"]);
        sort_docs(&mut v, OrderKey::Created, true);
        assert_eq!(names(&v), vec!["a.pdf", "c.pdf", "b.pdf"]);
    }

    #[test]
    fn manual_keeps_the_given_order_even_if_descending() {
        let base = vec![d("b10.pdf", 5, 9, 30), d("b2.pdf", 9, 1, 10), d("a.pdf", 1, 5, 20)];
        for descending in [false, true] {
            let mut v = base.clone();
            sort_docs(&mut v, OrderKey::Manual, descending);
            assert_eq!(names(&v), vec!["b10.pdf", "b2.pdf", "a.pdf"], "descending={descending}");
        }
    }

    #[test]
    fn manual_is_read_from_the_camel_case_key_the_interface_sends() {
        assert_eq!(serde_json::from_str::<OrderKey>("\"manual\"").unwrap(), OrderKey::Manual);
    }

    #[test]
    fn sorts_by_each_key() {
        let mut v = vec![d("b10.pdf", 5, 9, 30), d("b2.pdf", 9, 1, 10), d("a.pdf", 1, 5, 20)];
        sort_docs(&mut v, OrderKey::Natural, false);
        assert_eq!(names(&v), vec!["a.pdf", "b2.pdf", "b10.pdf"]);
        sort_docs(&mut v, OrderKey::Size, false);
        assert_eq!(names(&v), vec!["a.pdf", "b10.pdf", "b2.pdf"]);
        sort_docs(&mut v, OrderKey::Pages, true);
        assert_eq!(names(&v), vec!["b10.pdf", "a.pdf", "b2.pdf"]);
        sort_docs(&mut v, OrderKey::Modified, false);
        assert_eq!(names(&v), vec!["b2.pdf", "a.pdf", "b10.pdf"]);
    }

    #[test]
    fn sort_is_stable_for_equal_keys() {
        let mut v = vec![d("x.pdf", 1, 3, 0), d("y.pdf", 1, 3, 0), d("z.pdf", 1, 3, 0)];
        sort_docs(&mut v, OrderKey::Pages, false);
        assert_eq!(names(&v), vec!["x.pdf", "y.pdf", "z.pdf"]);
    }

    #[test]
    fn descending_keeps_ties_in_their_original_order_like_a_reversed_comparison() {
        let mut v = vec![d("A1.pdf", 2, 3, 0), d("b.pdf", 1, 3, 0), d("a1.pdf", 3, 3, 0), d("a01.pdf", 4, 3, 0)];
        sort_docs(&mut v, OrderKey::Natural, true);
        assert_eq!(names(&v), vec!["b.pdf", "A1.pdf", "a1.pdf", "a01.pdf"]);
        sort_docs(&mut v, OrderKey::Pages, true);
        assert_eq!(names(&v), vec!["b.pdf", "A1.pdf", "a1.pdf", "a01.pdf"]);
    }

    /// La comparación natural anterior (la que recorría los dos nombres en cada comparación): referencia de la equivalencia.
    fn reference_cmp(a: &str, b: &str) -> Ordering {
        let (mut ai, mut bi) = (a.chars().peekable(), b.chars().peekable());
        loop {
            match (ai.peek().copied(), bi.peek().copied()) {
                (None, None) => return Ordering::Equal,
                (None, _) => return Ordering::Less,
                (_, None) => return Ordering::Greater,
                (Some(x), Some(y)) if x.is_ascii_digit() && y.is_ascii_digit() => {
                    let (na, nb) = (take_digits(&mut ai), take_digits(&mut bi));
                    let (ta, tb) = (na.trim_start_matches('0'), nb.trim_start_matches('0'));
                    let o = ta.len().cmp(&tb.len()).then_with(|| ta.cmp(tb));
                    if o != Ordering::Equal {
                        return o;
                    }
                }
                (Some(x), Some(y)) => {
                    let (lx, ly) = (x.to_lowercase().next().unwrap_or(x), y.to_lowercase().next().unwrap_or(y));
                    if lx != ly {
                        return lx.cmp(&ly);
                    }
                    ai.next();
                    bi.next();
                }
            }
        }
    }

    fn random_name(next: &mut impl FnMut() -> u32) -> String {
        const ALPHABET: [char; 16] = ['a', 'B', 'b', 'É', 'é', 'ñ', '0', '0', '1', '2', '9', ' ', '-', '.', '_', 'Z'];
        (0..next() % 9).map(|_| ALPHABET[(next() % 16) as usize]).collect()
    }

    #[test]
    fn the_precomputed_natural_key_orders_exactly_like_the_previous_comparison() {
        let mut seed: u64 = 11;
        let mut next = move || {
            seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
            (seed >> 33) as u32
        };
        for _ in 0..20_000 {
            let (a, b) = (random_name(&mut next), random_name(&mut next));
            assert_eq!(natural_cmp(&a, &b), reference_cmp(&a, &b), "«{a}» frente a «{b}»");
        }
        for (a, b) in [("ab1", "ab."), ("ab", "ab."), ("x007y", "x7z"), ("x007", "x7"), ("doc 2", "doc 10"), ("", "0"), ("Á1", "á01")] {
            assert_eq!(natural_cmp(a, b), reference_cmp(a, b), "«{a}» frente a «{b}»");
        }
    }
}
