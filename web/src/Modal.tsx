import { X } from 'lucide-react';
import { FocusDialog } from '../../shared/ui/FocusDialog';

export default function Modal({
  title,
  ariaLabel,
  children,
  close,
  scrimClassName = '',
}: {
  title: string;
  ariaLabel?: string;
  children: React.ReactNode;
  close: () => void;
  scrimClassName?: string;
}) {
  return (
    <div className={`modal-scrim ${scrimClassName}`} onClick={close}>
      <FocusDialog
        as="section"
        open={true}
        onEscape={close}
        aria-label={ariaLabel ?? title}
        className="modal"
        onClick={(e) => e.stopPropagation()}
      >
        <header>
          <h2>{title}</h2>
          <button className="icon-button" aria-label="关闭" onClick={close}>
            <X size={20} />
          </button>
        </header>
        {children}
      </FocusDialog>
    </div>
  );
}
