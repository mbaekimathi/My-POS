import {
  FilePenLine,
  Megaphone,
  MessagesSquare,
  MessageSquareText,
} from "lucide-react";
import { roleBase } from "./api";

// Sidebar for the communications section — the SMS log, the message
// drafts and the trigger template settings. Scoped like kraNav: the
// Comm. Settings and Drafts links only exist inside this section,
// never on the global sidebar.
export function commsNav(user) {
  const base = roleBase(user);
  return [
    {
      icon: MessagesSquare,
      label: "Communications",
      to: `${base}/communications`,
      end: true,
    },
    {
      icon: Megaphone,
      label: "Compose",
      to: `${base}/communications/compose`,
    },
    {
      icon: FilePenLine,
      label: "Drafts",
      to: `${base}/communication-drafts`,
    },
    {
      icon: MessageSquareText,
      label: "Comm. Settings",
      to: `${base}/communication-settings`,
    },
  ];
}
