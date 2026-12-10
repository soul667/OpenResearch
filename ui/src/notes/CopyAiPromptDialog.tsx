import { useRef, useState } from "react";
import {
  Button,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Textarea,
} from "../components/ui";
import type { DialogContentProps } from "../dialog";
import { m } from "../paraglide/messages.js";
import { PI_DEBUG_COPY_AI_PROMPT } from "./copyAiPrompt";

export function CopyAiPromptDialog({
  initialPrompt,
  confirm,
  cancel,
  isDisabled,
  errorMessage,
}: DialogContentProps<string> & { initialPrompt: string }) {
  const [prompt, setPrompt] = useState(initialPrompt);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  return (
    <DialogContent initialFocus={inputRef} className="max-h-[90dvh] w-xl overflow-y-auto">
      <DialogHeader>
        <DialogTitle>{m.notes_copy_ai_prompt()}</DialogTitle>
        <DialogDescription>{m.notes_copy_ai_prompt_description()}</DialogDescription>
      </DialogHeader>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          confirm(prompt);
        }}
      >
        <div className="my-3">
          <Button
            type="button"
            disabled={isDisabled || prompt.includes(PI_DEBUG_COPY_AI_PROMPT)}
            onClick={() => {
              setPrompt([prompt.trim(), PI_DEBUG_COPY_AI_PROMPT].filter(Boolean).join("\n\n"));
              inputRef.current?.focus();
            }}
          >
            {m.notes_copy_ai_prompt_pi()}
          </Button>
        </div>
        <Textarea
          ref={inputRef}
          aria-label={m.notes_copy_ai_prompt()}
          className="max-h-[45dvh] min-h-36"
          rows={9}
          disabled={isDisabled}
          value={prompt}
          onChange={(event) => setPrompt(event.target.value)}
        />
        {errorMessage && <p role="alert" className="mt-2 text-sm text-accent-red">{errorMessage}</p>}
        <DialogFooter className="mt-4">
          <Button type="button" disabled={isDisabled} onClick={cancel}>{m.common_cancel()}</Button>
          <Button type="submit" variant="primary" disabled={isDisabled}>{m.common_save()}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}
