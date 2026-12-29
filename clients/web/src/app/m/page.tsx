import { Phone } from "@/components/phone/phone";

/**
 * The page for a paired phone. An unpaired phone gets it too, so it holds no
 * data: everything comes from the gateway in clients/remote afterwards.
 */
export default function PhonePage() {
  return <Phone />;
}
