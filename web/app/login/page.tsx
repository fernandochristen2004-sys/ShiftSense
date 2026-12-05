import type { Metadata } from "next";

import { Dashboard } from "../dashboard";

export const metadata: Metadata = { title: "Log in · ShiftSense" };

/** A bookmarkable login page; the home page starts on the landing page. */
export default function LogIn() {
  return <Dashboard start="login" />;
}
