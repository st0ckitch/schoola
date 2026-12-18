"use client";

import { ChevronDown, LoaderCircle, X } from "lucide-react";
import { Dialog as DialogPrimitive, DropdownMenu as MenuPrimitive, Switch as SwitchPrimitive, Tooltip as TooltipPrimitive } from "radix-ui";
import * as React from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { cn } from "@/lib/cn";
import { initials } from "@/lib/format";

// ---- Buttons ---------------------------------------------------------------------------

const BUTTON_VARIANTS = {
  primary: "bg-ink text-white hover:bg-ink-soft shadow-[inset_0_1px_0_rgb(255_255_255/0.14)]",
  accent: "bg-lime text-ink hover:bg-lime-deep shadow-[inset_0_-1px_0_rgb(0_0_0/0.08)]",
  outline: "bg-surface text-ink border border-line hover:border-line-strong hover:bg-wash",
  soft: "bg-ink/[0.05] text-ink hover:bg-ink/[0.09]",
  ghost: "text-ink-soft hover:bg-ink/[0.05] hover:text-ink",
  danger: "bg-surface text-rose-ink border border-line hover:bg-rose-wash hover:border-rose-ink/20",
} as const;

const BUTTON_SIZES = {
  sm: "h-8 gap-1.5 px-3 text-[13px]",
  md: "h-10 gap-2 px-4 text-sm",
  lg: "h-11 gap-2 px-5 text-[15px]",
  icon: "h-9 w-9",
  "icon-sm": "h-8 w-8",
} as const;

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: keyof typeof BUTTON_VARIANTS;
  size?: keyof typeof BUTTON_SIZES;
  loading?: boolean;
  icon?: React.ReactNode;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = "outline", size = "md", loading, icon, className, children, disabled, type = "button", ...props },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      className={cn(
        "inline-flex shrink-0 select-none items-center justify-center whitespace-nowrap rounded-full font-medium transition-[background-color,border-color,color,transform,box-shadow] duration-150 active:scale-[0.98] disabled:pointer-events-none disabled:opacity-45 [&_svg]:size-4 [&_svg]:shrink-0",
        BUTTON_VARIANTS[variant],
        BUTTON_SIZES[size],
        className,
      )}
      {...props}
    >
      {loading ? <LoaderCircle className="animate-spin" /> : icon}
      {children}
    </button>
  );
});

// ---- Form fields -----------------------------------------------------------------------

export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(function Input({ className, ...props }, ref) {
  const labelledBy = useFieldLabel();
  return <input ref={ref} aria-labelledby={props["aria-label"] ? undefined : labelledBy} className={cn("field h-10", className)} {...props} />;
});

interface TextareaProps extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  /** Grow with the content instead of scrolling. */
  autoGrow?: boolean;
}

export const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(function Textarea({ className, autoGrow, value, onInput, ...props }, ref) {
  const inner = React.useRef<HTMLTextAreaElement | null>(null);
  const labelledBy = useFieldLabel();
  const resize = React.useCallback(() => {
    const element = inner.current;
    if (!element || !autoGrow) return;
    element.style.height = "auto";
    element.style.height = `${element.scrollHeight + 2}px`;
  }, [autoGrow]);
  React.useLayoutEffect(resize, [resize, value]);
  return (
    <textarea
      ref={(node) => {
        inner.current = node;
        if (typeof ref === "function") ref(node);
        else if (ref) ref.current = node;
      }}
      value={value}
      aria-labelledby={props["aria-label"] ? undefined : labelledBy}
      onInput={(event) => {
        resize();
        onInput?.(event);
      }}
      className={cn("field min-h-[84px] resize-y leading-relaxed", autoGrow && "resize-none overflow-hidden", className)}
      {...props}
    />
  );
});

export const Select = React.forwardRef<HTMLSelectElement, React.SelectHTMLAttributes<HTMLSelectElement>>(function Select({ className, children, ...props }, ref) {
  const labelledBy = useFieldLabel();
  return (
    <div className={cn("relative", className)}>
      <select ref={ref} aria-labelledby={props["aria-label"] ? undefined : labelledBy} className="field h-10 appearance-none pr-9" {...props}>
        {children}
      </select>
      <ChevronDown className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
    </div>
  );
});

const FieldLabel = React.createContext<string | undefined>(undefined);
/** The id of the label of the surrounding Field, for controls that should be named by it. */
export const useFieldLabel = () => React.useContext(FieldLabel);

export function Field({ label, hint, children, className }: { label: React.ReactNode; hint?: React.ReactNode; children: React.ReactNode; className?: string }) {
  const id = React.useId();
  const body = React.useRef<HTMLDivElement>(null);
  return (
    <div className={cn("block", className)}>
      <div className="mb-1.5 flex items-baseline justify-between gap-3">
        <span id={id} onClick={() => body.current?.querySelector<HTMLElement>("input, textarea, select")?.focus()} className="shrink-0 whitespace-nowrap text-[13px] font-medium text-ink-soft">
          {label}
        </span>
        {hint ? <span className="min-w-0 truncate text-right text-xs text-faint">{hint}</span> : null}
      </div>
      <FieldLabel.Provider value={id}>
        <div ref={body}>{children}</div>
      </FieldLabel.Provider>
    </div>
  );
}

export function Switch({ checked, onCheckedChange, disabled, label }: { checked: boolean; onCheckedChange: (value: boolean) => void; disabled?: boolean; label?: string }) {
  return (
    <SwitchPrimitive.Root
      checked={checked}
      onCheckedChange={onCheckedChange}
      disabled={disabled}
      aria-label={label}
      className="relative h-6 w-10 shrink-0 rounded-full bg-line-strong transition-colors data-[state=checked]:bg-ink disabled:opacity-50"
    >
      <SwitchPrimitive.Thumb className="block size-[18px] translate-x-[3px] rounded-full bg-white shadow-sm transition-transform data-[state=checked]:translate-x-[19px]" />
    </SwitchPrimitive.Root>
  );
}

export function Segmented<T extends string>({
  value,
  onChange,
  options,
  size = "md",
  className,
}: {
  value: T;
  onChange: (value: T) => void;
  options: { value: T; label: React.ReactNode; icon?: React.ReactNode; title?: string }[];
  size?: "sm" | "md";
  className?: string;
}) {
  const labelledBy = useFieldLabel();
  return (
    <div role="radiogroup" aria-labelledby={labelledBy} className={cn("inline-flex rounded-full bg-ink/[0.05] p-[3px]", className)}>
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={active}
            title={option.title}
            onClick={() => onChange(option.value)}
            className={cn(
              "inline-flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-full font-medium transition-all duration-150 [&_svg]:size-3.5",
              size === "sm" ? "h-7 px-3 text-[12.5px]" : "h-[34px] px-3.5 text-[13px]",
              active ? "bg-surface text-ink shadow-[0_1px_2px_rgb(13_13_15/0.10)]" : "text-muted hover:text-ink",
            )}
          >
            {option.icon}
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

export function TabBar<T extends string>({ value, onChange, tabs, className }: { value: T; onChange: (value: T) => void; tabs: { id: T; label: string; count?: number | null }[]; className?: string }) {
  return (
    <div role="tablist" className={cn("flex gap-6 border-b border-line", className)}>
      {tabs.map((tab) => {
        const active = tab.id === value;
        return (
          <button
            key={tab.id}
            role="tab"
            aria-selected={active}
            onClick={() => onChange(tab.id)}
            className={cn("relative -mb-px flex items-center gap-2 border-b-2 pb-3 pt-1 text-sm font-medium transition-colors", active ? "border-ink text-ink" : "border-transparent text-muted hover:text-ink")}
          >
            {tab.label}
            {tab.count != null ? <span className={cn("rounded-full px-1.5 py-px text-[11px] tabular-nums", active ? "bg-ink text-white" : "bg-ink/[0.06] text-muted")}>{tab.count}</span> : null}
          </button>
        );
      })}
    </div>
  );
}

// ---- Display ---------------------------------------------------------------------------

const TONES = {
  neutral: "bg-ink/[0.05] text-ink-soft",
  ink: "bg-ink text-white",
  lime: "bg-lime-wash text-lime-ink",
  violet: "bg-violet-wash text-violet-ink",
  amber: "bg-amber-wash text-amber-ink",
  rose: "bg-rose-wash text-rose-ink",
  sky: "bg-sky-wash text-sky-ink",
  green: "bg-green-wash text-green-ink",
  outline: "border border-line text-muted",
} as const;
export type Tone = keyof typeof TONES;

export function Pill({ tone = "neutral", children, className, icon, title }: { tone?: Tone; children: React.ReactNode; className?: string; icon?: React.ReactNode; title?: string }) {
  return (
    <span title={title} className={cn("inline-flex h-[22px] items-center gap-1 whitespace-nowrap rounded-full px-2 text-[11.5px] font-medium leading-none [&_svg]:size-3", TONES[tone], className)}>
      {icon}
      {children}
    </span>
  );
}

export function Card({ className, children, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cn("rounded-[24px] border border-line bg-surface", className)} {...props}>
      {children}
    </div>
  );
}

export function SectionTitle({ title, hint, action, className }: { title: React.ReactNode; hint?: React.ReactNode; action?: React.ReactNode; className?: string }) {
  return (
    <div className={cn("flex items-end justify-between gap-4", className)}>
      <div>
        <h2 className="text-[19px] font-[450] leading-tight tracking-[-0.015em] text-ink">{title}</h2>
        {hint ? <p className="mt-1 text-[13px] text-muted">{hint}</p> : null}
      </div>
      {action}
    </div>
  );
}

export function Spinner({ className }: { className?: string }) {
  return <LoaderCircle className={cn("size-4 animate-spin text-muted", className)} />;
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn("skeleton rounded-xl", className)} />;
}

export function EmptyState({ icon, title, children, action, className }: { icon?: React.ReactNode; title: string; children?: React.ReactNode; action?: React.ReactNode; className?: string }) {
  return (
    <div className={cn("flex flex-col items-center justify-center px-6 py-14 text-center", className)}>
      {icon ? <div className="mb-4 flex size-12 items-center justify-center rounded-2xl bg-ink/[0.04] text-ink-soft [&_svg]:size-5">{icon}</div> : null}
      <h3 className="text-[15px] font-medium text-ink">{title}</h3>
      {children ? <p className="mt-1.5 max-w-sm text-[13.5px] leading-relaxed text-muted">{children}</p> : null}
      {action ? <div className="mt-5 flex flex-wrap justify-center gap-2">{action}</div> : null}
    </div>
  );
}

const AVATAR_TINTS = ["bg-lime-wash text-lime-ink", "bg-violet-wash text-violet-ink", "bg-sky-wash text-sky-ink", "bg-amber-wash text-amber-ink", "bg-rose-wash text-rose-ink"];

export function Avatar({ name, size = 28, className }: { name: string; size?: number; className?: string }) {
  const tint = AVATAR_TINTS[[...name].reduce((sum, char) => sum + char.charCodeAt(0), 0) % AVATAR_TINTS.length];
  return (
    <span className={cn("inline-flex shrink-0 items-center justify-center rounded-full font-semibold", tint, className)} style={{ width: size, height: size, fontSize: Math.round(size * 0.38) }}>
      {initials(name)}
    </span>
  );
}

export function Markdown({ children, className, compact }: { children: string; className?: string; compact?: boolean }) {
  return (
    <div className={cn("prose-doc", compact && "compact", className)}>
      <ReactMarkdown remarkPlugins={[remarkGfm]}>{children}</ReactMarkdown>
    </div>
  );
}

/** A quiet inline notice: explains a state or what to do next. */
export function Notice({ tone = "neutral", icon, children, action, className }: { tone?: "neutral" | "amber" | "rose" | "violet" | "lime"; icon?: React.ReactNode; children: React.ReactNode; action?: React.ReactNode; className?: string }) {
  const tones = {
    neutral: "bg-wash border-line text-ink-soft",
    amber: "bg-amber-wash/60 border-amber-ink/10 text-amber-ink",
    rose: "bg-rose-wash/70 border-rose-ink/10 text-rose-ink",
    violet: "bg-violet-wash/70 border-violet-ink/10 text-violet-ink",
    lime: "bg-lime-wash/70 border-lime-ink/10 text-lime-ink",
  };
  return (
    <div className={cn("flex items-start gap-3 rounded-2xl border px-4 py-3 text-[13.5px] leading-relaxed", tones[tone], className)}>
      {icon ? <span className="mt-0.5 shrink-0 [&_svg]:size-4">{icon}</span> : null}
      <div className="min-w-0 flex-1">{children}</div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>
  );
}

// ---- Overlays --------------------------------------------------------------------------

export function Tooltip({ label, children, side = "top" }: { label: React.ReactNode; children: React.ReactElement; side?: "top" | "bottom" | "left" | "right" }) {
  if (!label) return children;
  return (
    <TooltipPrimitive.Root delayDuration={250}>
      <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
      <TooltipPrimitive.Portal>
        <TooltipPrimitive.Content side={side} sideOffset={6} className="z-[80] max-w-[260px] animate-fade rounded-xl bg-ink px-2.5 py-1.5 text-xs leading-snug text-white shadow-pop">
          {label}
        </TooltipPrimitive.Content>
      </TooltipPrimitive.Portal>
    </TooltipPrimitive.Root>
  );
}

/** On open, put focus in the first text field when the dialog asks for input, otherwise on the dialog itself. */
function focusFirstField(event: Event) {
  event.preventDefault();
  const panel = event.currentTarget as HTMLElement | null;
  const field = panel?.querySelector<HTMLElement>("[data-autofocus], input:not([type=hidden]):not([type=checkbox]):not([type=file]):not([type=date]), textarea");
  (field ?? panel)?.focus();
}

function focusPanel(event: Event) {
  event.preventDefault();
  (event.currentTarget as HTMLElement | null)?.focus();
}

interface ModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: React.ReactNode;
  description?: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
  size?: "sm" | "md" | "lg" | "xl";
}

const MODAL_WIDTH = { sm: "max-w-[420px]", md: "max-w-[560px]", lg: "max-w-[760px]", xl: "max-w-[980px]" };

export function Modal({ open, onOpenChange, title, description, children, footer, size = "md" }: ModalProps) {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 animate-fade bg-ink/25 backdrop-blur-[3px]" />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          tabIndex={-1}
          onOpenAutoFocus={focusFirstField}
          className={cn("fixed left-1/2 top-1/2 z-50 flex max-h-[calc(100dvh-48px)] w-[calc(100vw-32px)] -translate-x-1/2 -translate-y-1/2 animate-rise flex-col rounded-[28px] border border-line bg-surface shadow-pop outline-none", MODAL_WIDTH[size])}
        >
          <div className="flex items-start justify-between gap-6 px-7 pb-1 pt-6">
            <div>
              <DialogPrimitive.Title className="text-[20px] font-[450] leading-tight tracking-[-0.015em]">{title}</DialogPrimitive.Title>
              {description ? <p className="mt-1.5 text-[13.5px] leading-relaxed text-muted">{description}</p> : null}
            </div>
            <DialogPrimitive.Close asChild>
              <Button variant="ghost" size="icon-sm" aria-label="Close" className="-mr-2 -mt-1">
                <X />
              </Button>
            </DialogPrimitive.Close>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-7 py-5">{children}</div>
          {footer ? <div className="flex items-center justify-end gap-2 border-t border-line px-7 py-4">{footer}</div> : null}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

interface SheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: React.ReactNode;
  eyebrow?: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
  width?: number;
  actions?: React.ReactNode;
}

/** A panel that slides in from the right for viewing and editing one item. */
export function Sheet({ open, onOpenChange, title, eyebrow, children, footer, width = 640, actions }: SheetProps) {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 animate-fade bg-ink/20 backdrop-blur-[2px]" />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          tabIndex={-1}
          onOpenAutoFocus={focusPanel}
          style={{ width: `min(${width}px, calc(100vw - 20px))` }}
          className="fixed bottom-2.5 right-2.5 top-2.5 z-50 flex animate-sheet flex-col rounded-[28px] border border-line bg-surface shadow-pop outline-none"
        >
          <div className="flex items-start justify-between gap-4 border-b border-line px-7 pb-5 pt-6">
            <div className="min-w-0">
              {eyebrow ? <div className="mb-2 flex flex-wrap items-center gap-1.5">{eyebrow}</div> : null}
              <DialogPrimitive.Title className="truncate text-[22px] font-[450] leading-tight tracking-[-0.02em]">{title}</DialogPrimitive.Title>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {actions}
              <DialogPrimitive.Close asChild>
                <Button variant="ghost" size="icon-sm" aria-label="Close">
                  <X />
                </Button>
              </DialogPrimitive.Close>
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-7 py-6">{children}</div>
          {footer ? <div className="flex items-center justify-between gap-2 border-t border-line px-7 py-4">{footer}</div> : null}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

export function Menu({ trigger, children, align = "end" }: { trigger: React.ReactElement; children: React.ReactNode; align?: "start" | "end" | "center" }) {
  return (
    <MenuPrimitive.Root>
      <MenuPrimitive.Trigger asChild>{trigger}</MenuPrimitive.Trigger>
      <MenuPrimitive.Portal>
        <MenuPrimitive.Content align={align} sideOffset={6} className="z-[70] min-w-[190px] animate-rise rounded-2xl border border-line bg-surface p-1.5 shadow-pop">
          {children}
        </MenuPrimitive.Content>
      </MenuPrimitive.Portal>
    </MenuPrimitive.Root>
  );
}

export function MenuItem({ icon, children, onSelect, danger, disabled }: { icon?: React.ReactNode; children: React.ReactNode; onSelect?: () => void; danger?: boolean; disabled?: boolean }) {
  return (
    <MenuPrimitive.Item
      disabled={disabled}
      onSelect={onSelect}
      className={cn(
        "flex cursor-pointer select-none items-center gap-2.5 rounded-xl px-2.5 py-2 text-[13.5px] outline-none transition-colors data-[disabled]:pointer-events-none data-[highlighted]:bg-ink/[0.05] data-[disabled]:opacity-40 [&_svg]:size-4",
        danger ? "text-rose-ink" : "text-ink-soft data-[highlighted]:text-ink",
      )}
    >
      {icon}
      {children}
    </MenuPrimitive.Item>
  );
}

export const MenuSeparator = () => <MenuPrimitive.Separator className="my-1 h-px bg-line" />;

/** Asks before a destructive action. */
export function Confirm({ open, onOpenChange, title, children, confirmLabel = "Delete", onConfirm }: { open: boolean; onOpenChange: (open: boolean) => void; title: string; children?: React.ReactNode; confirmLabel?: string; onConfirm: () => void | Promise<void> }) {
  const [busy, setBusy] = React.useState(false);
  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      size="sm"
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            variant="danger"
            loading={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await onConfirm();
                onOpenChange(false);
              } finally {
                setBusy(false);
              }
            }}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      <p className="text-[14px] leading-relaxed text-muted">{children}</p>
    </Modal>
  );
}

export const TooltipProvider = TooltipPrimitive.Provider;
