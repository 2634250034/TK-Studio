import * as Select from "@radix-ui/react-select";
import * as Dialog from "@radix-ui/react-dialog";
import { Check, ChevronsUpDown, X } from "lucide-react";
import type { ReactNode } from "react";
export function Picker({
  value,
  onChange,
  items,
  label,
  icon,
}: {
  value: string;
  onChange: (value: string) => void;
  items: string[][];
  label: string;
  icon?: ReactNode;
}) {
  return (
    <Select.Root value={value} onValueChange={onChange}>
      <Select.Trigger className="btn" aria-label={label}>
        {icon}
        <Select.Value />
        <ChevronsUpDown size={14} />
      </Select.Trigger>
      <Select.Portal>
        <Select.Content position="popper" sideOffset={5} className="menu">
          <Select.Viewport>
            {items.map(([key, name]) => (
              <Select.Item
                className="flex items-center justify-between gap-3 rounded-md px-3 py-2 outline-none data-[highlighted]:bg-[var(--hover)]"
                key={key}
                value={key}
              >
                <Select.ItemText>{name}</Select.ItemText>
                <Select.ItemIndicator>
                  <Check size={15} />
                </Select.ItemIndicator>
              </Select.Item>
            ))}
          </Select.Viewport>
        </Select.Content>
      </Select.Portal>
    </Select.Root>
  );
}
export function Sheet({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
}) {
  return (
    <Dialog.Root
      open
      onOpenChange={(o) => {
        if (!o) close();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-slate-950/30 backdrop-blur-[6px]" />
        <Dialog.Content aria-describedby={undefined} className="sheet">
          <div className="between mb-7">
            <Dialog.Title>{title}</Dialog.Title>
            <Dialog.Close className="btn" aria-label="关闭">
              <X size={16} />
            </Dialog.Close>
          </div>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
