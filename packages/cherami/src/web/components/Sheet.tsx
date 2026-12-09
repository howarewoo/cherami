// SPDX-License-Identifier: AGPL-3.0-only
// See LICENSE for the additional term under section 7(b).
import { Dialog } from "@base-ui/react/dialog";
import type { ReactNode, RefObject } from "react";
import { useConfig } from "../config-context";
import { Close } from "./icons";

/** A dialog on wide screens and a bottom sheet on phones (the layout is CSS). */
export function Sheet(props: {
  open: boolean;
  title: string;
  onClose: () => void;
  initialFocus?: RefObject<HTMLElement | null>;
  /** Where focus goes on close; false leaves it (for example on a new post). */
  finalFocus?: () => HTMLElement | null | false;
  children: ReactNode;
}) {
  const { labels } = useConfig();
  return (
    <Dialog.Root
      open={props.open}
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop data-ca="sheet-backdrop" />
        <Dialog.Popup
          data-ca="sheet"
          {...(props.initialFocus ? { initialFocus: props.initialFocus } : {})}
          {...(props.finalFocus ? { finalFocus: () => props.finalFocus?.() ?? true } : {})}
        >
          <div className="ca-sheet-head">
            <Dialog.Title>{props.title}</Dialog.Title>
            <Dialog.Close className="ca-icon-button" aria-label={labels.cancel}>
              <Close />
            </Dialog.Close>
          </div>
          <div className="ca-sheet-body">{props.children}</div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
