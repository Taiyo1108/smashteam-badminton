"use client";

import React from "react";
import { NotificationProvider } from "./NotificationContext";
import AnnouncementPopupModal from "./AnnouncementPopupModal";
import InvitationBlazePopupModal from "./InvitationBlazePopupModal";

export default function NotificationCenter({ children }: { children: React.ReactNode }) {
  return (
    <NotificationProvider>
      {children}
      <AnnouncementPopupModal />
      <InvitationBlazePopupModal />
    </NotificationProvider>
  );
}
