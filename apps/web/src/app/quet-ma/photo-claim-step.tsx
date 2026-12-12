'use client';

import { useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { CheckCircle2 } from 'lucide-react';
import { EXTERNAL_PHOTO_MAX, type ExternalPhotoChannel, type SubmitExternalPhotoClaimResponse } from '@tubutree/shared-types';
import { submitExternalPhotoClaim } from '@tubutree/app-core/api/external-points';
import { PHOTO_CHANNEL_OPTIONS, PHOTO_CLAIM_COPY as COPY } from '@tubutree/app-core/marketplace-photo-claim-copy';
import { Button } from '@/components/mini/button';
import { Card } from '@/components/mini/card';
import { Chip } from '@/components/mini/chip';
import { Icon } from '@/components/mini/icon';
import { Text } from '@/components/mini/text';
import { EvidenceUpload } from '@/components/evidence-upload';
import { coreHttp } from '@/lib/core-http';
import { actionErrorText } from '@/lib/error-text';

/**
 * R52: mã đơn sàn chưa có trên hệ thống (sàn chưa nối Pancake): khách chọn sàn, thêm 1–3 ảnh đơn (trình duyệt nén JPEG như ảnh minh chứng đổi trả)
 * rồi gửi. `phone` có = khách chưa đăng nhập (gửi kèm SĐT đã nhập ở bước quét).
 */
export function PhotoClaimStep({ code, phone }: { code: string; phone?: string | null }) {
  const [channel, setChannel] = useState<ExternalPhotoChannel | ''>('');
  const [photos, setPhotos] = useState<string[]>([]);
  const [photosBusy, setPhotosBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<SubmitExternalPhotoClaimResponse | null>(null);
  const sending = useRef(false);

  const send = useMutation({
    mutationFn: (v: { channel: ExternalPhotoChannel }) => submitExternalPhotoClaim(coreHttp, { code, channel: v.channel, photos, ...(phone ? { phone } : {}) }),
    onSuccess: (r) => {
      setDone(r);
      setError(null);
    },
    onError: (e) => setError(actionErrorText(e)),
  });

  const submit = async () => {
    if (sending.current) return;
    if (!channel) return setError(COPY.needChannel);
    if (photosBusy) return setError(COPY.photosBusy);
    if (photos.length === 0) return setError(COPY.needPhoto);
    sending.current = true;
    try {
      await send.mutateAsync({ channel });
    } catch {
      /* câu lỗi đã đặt ở onError */
    } finally {
      sending.current = false;
    }
  };

  if (done) {
    return (
      <Card variant="outline" padding={16} style={{ marginTop: 'var(--space-inline-md)' }}>
        <div role="status" data-testid="photo-claim-done" className="flex gap-2.5">
          <Icon icon={CheckCircle2} tone="brand" />
          <Text variant="body-sm" as="div">
            {done.message}
          </Text>
        </div>
      </Card>
    );
  }

  return (
    <Card variant="outline" padding={16} style={{ marginTop: 'var(--space-inline-md)' }}>
      <form
        noValidate
        aria-label={COPY.title}
        data-testid="photo-claim-step"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <Text variant="label" as="h2">
          {COPY.title}
        </Text>
        <Text variant="body-sm" tone="secondary" as="p" style={{ marginTop: 'var(--space-inline-xs)' }}>
          {COPY.intro}
        </Text>
        <fieldset className="mt-3">
          <legend>
            <Text variant="label" as="span">
              {COPY.channelLabel}
            </Text>
          </legend>
          <div className="mt-2 flex flex-wrap gap-2">
            {PHOTO_CHANNEL_OPTIONS.map((o) => (
              <Chip
                key={o.value}
                selected={channel === o.value}
                onPress={() => {
                  setChannel(o.value);
                  setError(null);
                }}
              >
                {o.label}
              </Chip>
            ))}
          </div>
        </fieldset>
        <div className="mt-3">
          <EvidenceUpload
            value={photos}
            onChange={(next) => {
              setPhotos(next);
              setError(null);
            }}
            max={EXTERNAL_PHOTO_MAX}
            disabled={send.isPending}
            onBusyChange={setPhotosBusy}
            label={COPY.photosLabel}
            hint={COPY.photosHint}
          />
        </div>
        {error && (
          <div className="mt-2" data-testid="photo-claim-error">
            <Text variant="body-sm" tone="danger" as="div">
              <span role="alert">{error}</span>
            </Text>
          </div>
        )}
        <div className="mt-3">
          <Button type="submit" fullWidth size="lg" loading={send.isPending}>
            {COPY.submit}
          </Button>
        </div>
      </form>
    </Card>
  );
}
