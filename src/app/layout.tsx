import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Atmos — Real-Time Photo-to-Weather & Hydrology Engine",
  description:
    "Transform any photograph into a live 60 FPS rain, puddle hydrology, snow accumulation, and wind-sway simulation powered by Nano Banana 3.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark">
      <body className="bg-[#06080d] text-slate-100 antialiased selection:bg-sky-500/30">
        {children}
      </body>
    </html>
  );
}
