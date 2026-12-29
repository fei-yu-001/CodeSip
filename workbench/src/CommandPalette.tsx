import { useEffect, useMemo, useRef, useState } from 'react';
import { CornerDownLeft, Search, X, type LucideIcon } from 'lucide-react';
import { useCombobox } from '../../shared/ui';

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
    const timer = window.setTimeout(() => inputRef.current?.focus(), 40);
    return () => window.clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const combobox = useCombobox({
    items: filtered,
    open,
    onOpenChange: (nextOpen) => {
      if (!nextOpen) onClose();
    },
    activeIndex: filtered.length > 0 ? Math.min(active, filtered.length - 1) : -1,
    onActiveIndexChange: setActive,
    onSelect: (item) => {
      item.run();
      onClose();
    },
  });

  if (!open) return null;

  return (
    <div className="palette-layer" role="dialog" aria-modal="true" aria-label="命令面板">
      <button className="palette-backdrop" onClick={onClose} aria-label="关闭命令面板" />
      <div className="palette-panel">
        <header className="palette-input">
          <Search size={17} aria-hidden="true" />
          <input
            ref={inputRef}
            {...combobox.getInputProps({
              value: query,
              onChange: (event) => {
                setQuery(event.target.value);
                setActive(0);
              },
              placeholder: '搜索页面或执行操作',
              'aria-label': '搜索页面或执行操作',
            })}
          />
          <button type="button" className="palette-close" onClick={onClose} aria-label="关闭">
            <X size={15} aria-hidden="true" />
          </button>
        </header>
        <div {...combobox.getListboxProps({ className: 'palette-list', 'aria-label': '命令列表' })}>
          {filtered.length === 0 && <p className="palette-empty">没有匹配的页面或操作</p>}
          {filtered.map((item, index) => {
            const Icon = item.icon;
            const isActive = index === active;
            return (
              <button
                key={item.id}
                {...combobox.getOptionProps(item, index, {
                  className: `palette-item ${isActive ? 'active' : ''}`,
                })}
              >
                <span className="palette-icon">
                  <Icon size={16} aria-hidden="true" />
                </span>
                <span className="palette-copy">
                  <strong>{item.label}</strong>
                  <span>{item.hint}</span>
                </span>
                {isActive && <CornerDownLeft size={14} aria-hidden="true" />}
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
