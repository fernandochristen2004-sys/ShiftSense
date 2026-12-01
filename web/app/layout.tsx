import type { Metadata } from "next";
import "@fontsource-variable/inter";
import "./globals.css";

export const metadata: Metadata = {
  title: "ShiftSense",
  description: "Restaurant schedules that follow your rules and recover from call-outs.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full bg-[#f5f7fa] text-slate-900">{children}</body>
    </html>
  );
}
