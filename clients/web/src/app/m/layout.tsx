import type { Metadata, Viewport } from "next";

export const metadata: Metadata = {
  title: "Mirage",
  description: "Follow and steer a run on your computer.",
  manifest: "/m/manifest.webmanifest",
  appleWebApp: { capable: true, title: "Mirage", statusBarStyle: "black-translucent" },
  icons: { apple: "/m/icon-180.png" },
  formatDetection: { telephone: false, address: false, email: false },
};

export const viewport: Viewport = {
  width: "device-width", initialScale: 1, viewportFit: "cover", themeColor: "#0a1215", colorScheme: "dark",
  // The keyboard makes the page smaller instead of covering the text field.
  interactiveWidget: "resizes-content",
};

export default function PhoneLayout({ children }: { children: React.ReactNode }) {
  return children;
}
