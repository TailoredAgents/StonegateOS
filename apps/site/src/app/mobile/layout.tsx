import type { Metadata, Viewport } from "next";

export const metadata: Metadata = {
  title: "StonegateOS Mobile",
  manifest: "/manifest.webmanifest",
  appleWebApp: {
    capable: true,
    title: "StonegateOS",
    statusBarStyle: "black-translucent",
  },
  robots: {
    index: false,
    follow: false,
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#020617",
};

export default function MobileLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <>
      {/* Scoped to mobile; shared team components keep their desktop styles. */}
      <style>{`
      @media(max-height:500px){[data-mobile-screen=inbox]>div>header{display:none}}
      [data-mobile-shell]{color-scheme:dark;overflow-wrap:anywhere}
      [data-mobile-shell] input,[data-mobile-shell] select,[data-mobile-shell] textarea{font-size:16px;max-width:100%;min-width:0}
      [data-mobile-shell] button,[data-mobile-shell] summary{min-height:44px}
      [data-mobile-shell] input[type=checkbox],[data-mobile-shell] input[type=radio]{min-height:initial}
      [data-mobile-shell] input[type=date]::-webkit-calendar-picker-indicator{opacity:1}
    `}</style>
      {children}
    </>
  );
}
