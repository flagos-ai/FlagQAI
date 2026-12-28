import { useRef, useEffect, useState } from "react";
import { Modal } from "./Modal";
import { useLocale } from "./Locale";
import { CloseButton } from "./CloseButton";

type Decision = {
  title: string;
  message: string;
  action: string;
  danger?: boolean;
  field?: { label: string; value: string; validate: (value: string) => string };
};

// Resolve with null on dismissal, including navigation away from the owner.
export function useDecision() {
  const [pending, set] = useState<Decision>();
  const reply = useRef<((value: string | null) => void) | null>(null);
  useEffect(
    () => () => {
      reply.current?.(null);
      reply.current = null;
    },
    [],
  );
  function ask(options: Decision) {
    return new Promise<string | null>((resolve) => {
      if (reply.current) return resolve(null);
      reply.current = resolve;
      set(options);
    });
  }
  function finish(value: string | null) {
    reply.current?.(value);
    reply.current = null;
    set(undefined);
  }
  return {
    ask,
    decision: pending && <DecisionDialog options={pending} finish={finish} />,
  };
}

function DecisionDialog({
  options,
  finish,
}: {
  options: Decision;
  finish: (value: string | null) => void;
}) {
  const { chinese: cn } = useLocale();
  const { title, message, action, field, danger } = options;
  const input = useRef<HTMLInputElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const [text, edit] = useState(field?.value ?? "");
  useEffect(() => {
    input.current?.select();
  }, []);
  const value = text.trim();
  const error = field?.validate(value);
  const disabled = !!field && (!!error || value === field.value);
  const dismiss = () => finish(null);
  return (
    <Modal
      className="fq-decision"
      label={title}
      onClose={dismiss}
      initialFocus={field ? input : cancel}
    >
      <header>
        <h2>{title}</h2>
        <CloseButton label={cn ? "关闭" : "Close"} onClick={dismiss} />
      </header>
      {message && <p>{message}</p>}
      {field && (
        <label>
          {field.label}
          <input
            ref={input}
            value={text}
            aria-invalid={!!error}
            onChange={(e) => edit(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                e.preventDefault();
                if (!disabled) finish(value);
              }
            }}
          />
        </label>
      )}
      {error && <p role="alert">{error}</p>}
      <footer>
        <button type="button" ref={cancel} onClick={dismiss}>
          {cn ? "取消" : "Cancel"}
        </button>
        <button
          type="button"
          disabled={disabled}
          className={danger ? "fq-destructive" : "primary"}
          onClick={() => finish(field ? value : action)}
        >
          {action}
        </button>
      </footer>
    </Modal>
  );
}
