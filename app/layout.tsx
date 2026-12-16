import type { Metadata } from 'next';

import { ApiKeyBanner } from '@/components/api-key-banner';
import { AppSidebar } from '@/components/app-sidebar';
import { Byline } from '@/components/by-line';
import { KeyProvider } from '@/components/key-provider';
import { ThemeProvider } from '@/components/theme-provider';
import { Card } from '@/components/ui/card';
import { SidebarInset, SidebarProvider, SidebarTrigger } from '@/components/ui/sidebar';
import { Toaster } from '@/components/ui/sonner';

import './globals.css';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: {
    default: 'Local-first ElevenLabs Workbench',
    template: '%s | ElevenLabs Workbench',
  },
  description: 'Local editing and browser history with ElevenLabs cloud generation.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning className="dark">
      <body className="overflow-x-hidden w-full">
        <ThemeProvider
          attribute="class"
          defaultTheme="dark"
          enableSystem={false}
          storageKey="tts-workbench-theme-mode"
          disableTransitionOnChange
        >
          <KeyProvider>
            <SidebarProvider>
              <AppSidebar />
              <SidebarInset className="background min-w-0 w-full overflow-hidden">
                <header className="relative flex h-[60px] shrink-0 items-center justify-between px-3">
                  <SidebarTrigger />
                  <ApiKeyBanner />
                </header>
                <div className="p-2 lg:p-4 min-w-0 w-full">
                  <div className="mx-auto max-w-[1800px] space-y-3 px-2 lg:px-4 lg:py-1 min-w-0 w-full">
                    <Card className="border-gradient rounded-lg p-px shadow-lg min-w-0 w-full">
                      <div className="bg-card rounded-lg min-w-0 w-full">{children}</div>
                    </Card>
                    <Byline />
                  </div>
                </div>
              </SidebarInset>
            </SidebarProvider>
          </KeyProvider>
          <Toaster />
        </ThemeProvider>
      </body>
    </html>
  );
}
