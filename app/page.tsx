import type { Metadata } from "next";
import { Landing } from "./components/landing";

export const metadata: Metadata = {
  title: "BantayDose | A shared medication schedule for families",
  description: "Help your family see what’s due, share responsibility, and record what happened with each medication dose.",
};

export default function Home() {
  return <Landing />;
}
