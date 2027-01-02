"use client";

import { useState } from "react";
import { FigBellIcon } from "@/components/figma-icons";
import { useAnnouncements } from "@/components/announcements/announcements-provider";
import { NotificationsPopup } from "@/components/announcements/notifications-popup";

/** La cloche ouvre le centre des notifications en fenêtre, sans changer de page. */
export function AnnouncementBell() {
  const { notices, refresh, refreshAdminNotices } = useAnnouncements();
  const [open, setOpen] = useState(false);
  const count = notices.length;

  return (
    <>
      <button
        type="button"
        onClick={() => { setOpen(true); void refresh(); void refreshAdminNotices(); }}
        aria-label={count > 0 ? `${count} notification${count > 1 ? "s" : ""}` : "Notifications"}
        aria-haspopup="dialog"
        title="Notifications"
        className="relative grid size-9 shrink-0 place-items-center rounded-full text-white/70 transition-colors duration-200 hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-brand max-[380px]:size-8 sm:size-10"
      >
        <FigBellIcon className="size-5" />
        {count > 0 && (
          <span className="absolute -right-0.5 -top-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-brand px-1 text-[9px] font-bold text-white">
            {count}
          </span>
        )}
      </button>
      <NotificationsPopup open={open} onClose={() => setOpen(false)} />
    </>
  );
}
