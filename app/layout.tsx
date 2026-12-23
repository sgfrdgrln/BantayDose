import type { Metadata } from "next";
import localFont from "next/font/local";
import "./globals.css";

const inter = localFont({
  src: "../node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2",
  variable: "--font-inter", display: "swap", weight: "100 900",
});

export const metadata: Metadata = {
  title: "BantayDose | Family care schedule",
  description: "A shared medication schedule for family caregivers.",
  icons: { icon: "/BantayDose-Icon.svg" },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return <html lang="en" className={inter.variable}><body>
    <a href="#main" className="skip-link">Skip to main content</a>{children}
  </body></html>;
}
