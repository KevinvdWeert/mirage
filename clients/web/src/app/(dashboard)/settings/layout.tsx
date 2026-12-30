import { browserConfig } from "@/lib/browser-config";
import { BrowserConfigProvider } from "@/lib/browser-config-context";

/** Only this page shows the addresses of the local services, so no other page contains them. */
export default function SettingsLayout({ children }: { children: React.ReactNode }) {
  return <BrowserConfigProvider config={browserConfig(process.env)}>{children}</BrowserConfigProvider>;
}
