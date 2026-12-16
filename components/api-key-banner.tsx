'use client';

import { KeyIcon } from 'lucide-react';
import { useId, useRef, useState } from 'react';

import { useKey } from '@/components/key-provider';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';

interface ApiKeyBannerProps {
  variant?: 'header' | 'sidebar' | 'hero';
}

export function ApiKeyBanner({ variant = 'header' }: ApiKeyBannerProps) {
  const [revision, setKey] = useKey();
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const fieldId = useId();
  const configured = revision !== null;

  const save = async (key: string | null) => {
    if (saving || key === '') return;
    if (input.current) input.current.value = '';
    setSaving(true);
    try {
      if (await setKey(key)) setOpen(false);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button
          className={cn(
            'flex items-center gap-2 font-medium transition-all',
            variant === 'header' ? 'rounded-full' : 'w-full rounded',
            configured
              ? 'bg-green-600/20 text-green-500 hover:bg-green-600/30'
              : 'bg-violet-500/15 text-violet-300 hover:bg-violet-500/25'
          )}
          variant="ghost"
          size={variant === 'header' ? 'sm' : 'default'}
        >
          <KeyIcon />
          {configured ? 'API Key Set' : 'Set API Key'}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>ElevenLabs API Key</DialogTitle>
          <DialogDescription>
            Only use a server you trust. This host receives your key and forwards requests,
            including text and uploads, to ElevenLabs. Generation is remote and may incur charges.
            ElevenLabs may retain inputs and results.
          </DialogDescription>
        </DialogHeader>
        <div className="text-muted-foreground space-y-2 text-sm">
          <p>
            This browser keeps your key in an encrypted HttpOnly cookie for up to 14 days.
            The server can decrypt it. All tabs in this browser profile share the key and workspace.
          </p>
          <p>
            Removing the cookie leaves browser history, files and provider data intact.
            To revoke a key, use your{' '}
            <a
              href="https://elevenlabs.io/app/settings/api-keys"
              target="_blank"
              rel="noopener noreferrer"
              className="underline"
            >
              ElevenLabs account
            </a>.
          </p>
        </div>
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            void save(input.current?.value.trim() ?? '');
          }}
        >
          <div className="space-y-2">
            <Label htmlFor={fieldId}>{configured ? 'New API Key' : 'API Key'}</Label>
            <Input
              ref={input}
              id={fieldId}
              type="password"
              required
              disabled={saving}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              placeholder="Enter your ElevenLabs API key"
            />
          </div>
          <DialogFooter className="gap-2">
            {configured && (
              <Button type="button" variant="outline" disabled={saving} onClick={() => void save(null)}>
                Remove API Key
              </Button>
            )}
            <Button type="submit" disabled={saving}>
              {saving ? 'Saving…' : 'Save Changes'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
