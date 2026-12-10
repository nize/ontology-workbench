import { Suspense } from "react";
import type { Metadata } from "next";
import { Providers } from "@/components/providers";
import { OntologyBoundary } from "@/components/ontology-picker";
import { Shell } from "@/components/shell";
import "./globals.css";

export const metadata: Metadata = {
  title: "Ontology Workbench",
  description: "Explore ontologies",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body>
        <Providers>
          <Suspense fallback={<div className="h-screen w-full flex items-center justify-center">Loading...</div>}>
            <OntologyBoundary><Shell>{children}</Shell></OntologyBoundary>
          </Suspense>
        </Providers>
      </body>
    </html>
  );
}
