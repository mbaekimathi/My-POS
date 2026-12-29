import { MessagesSquare, MessageSquareText } from "lucide-react";
import { roleBase } from "./api";

// Sidebar for the communications section — the SMS log plus the trigger
// template settings. Scoped like kraNav: the Comm. Settings link only
// exists inside this section, never on the global sidebar.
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
      icon: MessageSquareText,
      label: "Comm. Settings",
      to: `${base}/communication-settings`,
    },
  ];
}
