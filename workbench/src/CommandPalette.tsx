import { useEffect, useMemo, useRef, useState } from 'react';
import { CornerDownLeft, Search, X, type LucideIcon } from 'lucide-react';
import { useFocusLayer } from '../../shared/ui/focusLayer';

export interface CommandItem {
  id: string;
  label: string;
  hint: string;
  icon: LucideIcon;
  run: () => void;
}

interface Props {
  open: boolean;
  items: CommandItem[];
  onClose: () => void;
}

export default function CommandPalette({ open, items, onClose }: Props) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const panelRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const filtered = useMemo(() => {
    const value = query.trim().toLowerCase();
    if (!value) return items;
    return items.filter((item) =>
      `${item.label} ${item.hint}`.toLowerCase().includes(value),
    );
  }, [items, query]);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setActive(0);
  }, [open]);

  useFocusLayer({
    active: open,
    containerRef: panelRef,
    initialFocusRef: inputRef,
    onEscape: onClose,
  });

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        setActive((value) => Math.min(filtered.length - 1, value + 1));
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault();
        setActive((value) => Math.max(0, value - 1));
      }
      if (event.key === 'Enter') {
        event.preventDefault();
        const item = filtered[active];
        if (item) {
          item.run();
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, filtered, active, onClose]);

  if (!open) return null;

  return (
    <div className="palette-layer">
      <button
        type="button"
        className="palette-backdrop"
        tabIndex={-1}
        aria-hidden="true"
        data-focus-layer-backdrop="true"
        onClick={onClose}
      />
      <div
        ref={panelRef}
        className="palette-panel"
        role="dialog"
        aria-modal="true"
        aria-label="命令面板"
        tabIndex={-1}
      >
        <header className="palette-input">
          <Search size={17} />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActive(0);
            }}
            placeholder="搜索页面或执行操作"
            aria-label="搜索页面或执行操作"
          />
          <button className="palette-close" onClick={onClose} aria-label="关闭">
            <X size={15} />
          </button>
        </header>
        <div className="palette-list" role="listbox">
          {filtered.length === 0 && <p className="palette-empty">没有匹配的页面或操作</p>}
          {filtered.map((item, index) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                className={`palette-item ${index === active ? 'active' : ''}`}
                onMouseEnter={() => setActive(index)}
                onClick={() => {
                  item.run();
                  onClose();
                }}
                role="option"
                aria-selected={index === active}
              >
                <span className="palette-icon">
                  <Icon size={16} />
                </span>
                <span className="palette-copy">
                  <strong>{item.label}</strong>
                  <span>{item.hint}</span>
                </span>
                {index === active && <CornerDownLeft size={14} />}
              </button>
            );
          })}
        </div>
        <footer className="palette-foot">
          <span>
            <kbd>↑</kbd>
            <kbd>↓</kbd> 选择
          </span>
          <span>
            <kbd>Enter</kbd> 打开
          </span>
          <span>
            <kbd>Esc</kbd> 关闭
          </span>
        </footer>
      </div>
    </div>
  );
}
