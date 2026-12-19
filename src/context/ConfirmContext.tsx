import React, { createContext, useContext, useState, useCallback, ReactNode } from 'react';
import { AlertTriangle, Edit3, Trash2, CheckCircle2, Send, X, Check, Save } from 'lucide-react';

export type ConfirmType = 'delete' | 'edit' | 'save' | 'send' | 'warning' | 'info';

export interface ConfirmOptions {
  title: string;
  message?: string;
  description?: string;
  itemDetail?: string;
  type?: ConfirmType;
  confirmText?: string;
  cancelText?: string;
}

interface ConfirmContextType {
  confirm: (options: ConfirmOptions) => Promise<boolean>;
}

const ConfirmContext = createContext<ConfirmContextType | undefined>(undefined);

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [isOpen, setIsOpen] = useState(false);
  const [options, setOptions] = useState<ConfirmOptions | null>(null);
  const [resolver, setResolver] = useState<((value: boolean) => void) | null>(null);

  const confirm = useCallback((opts: ConfirmOptions): Promise<boolean> => {
    setOptions(opts);
    setIsOpen(true);
    return new Promise<boolean>((resolve) => {
      setResolver(() => resolve);
    });
  }, []);

  const handleConfirm = () => {
    setIsOpen(false);
    if (resolver) resolver(true);
  };

  const handleCancel = () => {
    setIsOpen(false);
    if (resolver) resolver(false);
  };

  const type = options?.type || 'save';

  const getHeaderStyles = () => {
    switch (type) {
      case 'delete':
        return {
          bg: 'bg-red-500/[0.06] border-[var(--border-light)]',
          titleColor: 'text-red-500 dark:text-red-400',
          icon: <AlertTriangle className="w-4 h-4 text-red-500 shrink-0" />,
          btnClass: 'bg-red-600 hover:bg-red-500 text-white',
          btnIcon: <Trash2 className="w-3.5 h-3.5 shrink-0" />,
          defaultConfirmText: 'ยืนยันการลบ'
        };
      case 'edit':
        return {
          bg: 'bg-[var(--bg-secondary)] border-[var(--border-light)]',
          titleColor: 'text-[var(--text-primary)]',
          icon: <Edit3 className="w-4 h-4 text-amber-500 shrink-0" />,
          btnClass: 'bg-[var(--primary-color)] hover:opacity-90 text-[var(--primary-foreground)]',
          btnIcon: <Edit3 className="w-3.5 h-3.5 shrink-0" />,
          defaultConfirmText: 'ยืนยันการแก้ไข'
        };
      case 'send':
        return {
          bg: 'bg-[var(--bg-secondary)] border-[var(--border-light)]',
          titleColor: 'text-[var(--text-primary)]',
          icon: <Send className="w-4 h-4 text-blue-500 shrink-0" />,
          btnClass: 'bg-[var(--primary-color)] hover:opacity-90 text-[var(--primary-foreground)]',
          btnIcon: <Send className="w-3.5 h-3.5 shrink-0" />,
          defaultConfirmText: 'ยืนยันการส่ง'
        };
      case 'warning':
        return {
          bg: 'bg-amber-500/[0.06] border-[var(--border-light)]',
          titleColor: 'text-amber-600 dark:text-amber-400',
          icon: <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0" />,
          btnClass: 'bg-[var(--primary-color)] hover:opacity-90 text-[var(--primary-foreground)]',
          btnIcon: <Check className="w-3.5 h-3.5 shrink-0" />,
          defaultConfirmText: 'ยืนยัน'
        };
      case 'save':
      default:
        return {
          bg: 'bg-[var(--bg-secondary)] border-[var(--border-light)]',
          titleColor: 'text-[var(--text-primary)]',
          icon: <CheckCircle2 className="w-4 h-4 text-[var(--text-primary)] shrink-0" />,
          btnClass: 'bg-[var(--primary-color)] hover:opacity-90 text-[var(--primary-foreground)]',
          btnIcon: <Save className="w-3.5 h-3.5 shrink-0" />,
          defaultConfirmText: 'ยืนยันการบันทึก'
        };
    }
  };

  const style = getHeaderStyles();

  return (
    <ConfirmContext.Provider value={{ confirm }}>
      {children}
      {isOpen && options && (
        <div className="fixed inset-0 z-[99999] flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-fade-in">
          <div 
            className="bg-[var(--bg-card)] border border-[var(--border-medium)] rounded-[10px] w-full max-w-md overflow-hidden animate-scale-up"
            role="dialog"
            aria-modal="true"
          >
            {/* Header */}
            <div className={`flex items-center justify-between px-5 py-3.5 border-b ${style.bg}`}>
              <h3 className={`font-sans font-semibold text-sm sm:text-base flex items-center gap-2 ${style.titleColor}`}>
                {style.icon}
                <span>{options.title}</span>
              </h3>
              <button
                type="button"
                onClick={handleCancel}
                className="p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] rounded-lg transition-colors cursor-pointer"
                aria-label="ปิด"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Content Body */}
            <div className="p-5 space-y-4">
              <p className="text-sm text-[var(--text-primary)] leading-relaxed">
                {options.message || 'คุณต้องการดำเนินการรายการนี้ใช่หรือไม่?'}
              </p>

              {options.description && (
                <p className="text-xs text-[var(--text-secondary)] leading-normal">
                  {options.description}
                </p>
              )}

              {options.itemDetail && (
                <div className="p-3 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-light)] text-xs text-[var(--text-primary)] font-medium">
                  {options.itemDetail}
                </div>
              )}

              {/* Actions */}
              <div className="flex justify-end gap-2.5 pt-4 border-t border-[var(--border-light)]">
                <button
                  type="button"
                  onClick={handleCancel}
                  className="px-3.5 py-2 rounded-lg text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] transition-colors border border-[var(--border-light)] cursor-pointer"
                >
                  {options.cancelText || 'ยกเลิก'}
                </button>
                <button
                  type="button"
                  onClick={handleConfirm}
                  className={`px-4 py-2 rounded-lg text-xs font-medium transition-opacity flex items-center gap-1.5 cursor-pointer ${style.btnClass}`}
                  autoFocus
                >
                  {style.btnIcon}
                  <span>{options.confirmText || style.defaultConfirmText}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </ConfirmContext.Provider>
  );
}

export function useConfirm() {
  const context = useContext(ConfirmContext);
  if (!context) {
    throw new Error('useConfirm must be used within a ConfirmProvider');
  }
  return context;
}
