import './globals.css';

export const metadata = {
  title: 'Flaschenaufbereitung – Gasflaschenklinik',
  description: 'Tageserfassung für die Flaschenaufbereitung',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="de">
      <body>{children}</body>
    </html>
  );
}
