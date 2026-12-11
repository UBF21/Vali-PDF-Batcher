import { CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandShortcut } from "@/components/ui/command";

/** Una acción de la paleta: se busca por su texto y, si tiene atajo, se muestra al lado. */
export interface PaletteCommand {
  id: string;
  label: string;
  keys?: string;
  run: () => void;
}

/** Paleta de comandos (Ctrl K, spec §5.20): buscar una acción de la aplicación y ejecutarla sin tocar el ratón. */
export function CommandPalette({ open, onOpenChange, commands }: { open: boolean; onOpenChange: (open: boolean) => void; commands: PaletteCommand[] }) {
  return (
    <CommandDialog open={open} onOpenChange={onOpenChange} title="Paleta de comandos" description="Escribe para buscar una acción y pulsa Intro para ejecutarla.">
      <CommandInput placeholder="Escribe una acción…" />
      <CommandList>
        <CommandEmpty>Ningún comando coincide.</CommandEmpty>
        <CommandGroup heading="Acciones">
          {commands.map((c) => (
            <CommandItem
              key={c.id}
              value={c.label}
              onSelect={() => {
                onOpenChange(false);
                c.run();
              }}
            >
              {c.label}
              {c.keys && <CommandShortcut>{c.keys}</CommandShortcut>}
            </CommandItem>
          ))}
        </CommandGroup>
      </CommandList>
    </CommandDialog>
  );
}
