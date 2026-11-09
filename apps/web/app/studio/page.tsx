import type { Metadata } from "next";

import { CergStudio } from "../../components/cerg-studio";

export const metadata: Metadata = {
  title: "CERG Studio · S13 + S26",
  description: "Local evidence processing with Claude generation and review.",
};

export default function StudioPage() {
  return <CergStudio />;
}
