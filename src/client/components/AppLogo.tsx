// The app icon as the logo of the login page and the sidebar: the same file as the home-screen icon
// (public/icon.svg, coloured in the accent colour by `npm run pwa-assets`), so the two always match.
// Decorative, the app name stands next to it.
export function AppLogo({ className }: { className?: string }) {
  return <img src="/icon.svg" alt="" aria-hidden className={className} />;
}
