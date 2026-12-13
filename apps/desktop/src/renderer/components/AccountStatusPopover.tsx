import { useImperativeHandle, useLayoutEffect, useRef, type ComponentProps } from "react";

export function AccountStatusPopover({ ref, ...props }: ComponentProps<"div">) {
  const panel = useRef<HTMLDivElement>(null);
  useImperativeHandle(ref, () => panel.current!, []);
  useLayoutEffect(() => {
    panel.current!.showPopover();
  }, []);

  return <div {...props} ref={panel} popover="manual" className="codex-account-status-popover" role="menu" />;
}
