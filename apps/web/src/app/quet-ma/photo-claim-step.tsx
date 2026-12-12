'use client';

import { useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { CheckCircle2 } from 'lucide-react';
import { EXTERNAL_PHOTO_MAX, EXTERNAL_PHOTO_MAX_DATA_URL_LENGTH, type ExternalPhotoChannel, type SubmitExternalPhotoClaimResponse } from '@tubutree/shared-types';
import { submitExternalPhotoClaim } from '@tubutree/app-core/api/external-points';
import { publicConfigQuery } from '@tubutree/app-core/queries/config';
import { PHOTO_CHANNEL_OPTIONS, PHOTO_CLAIM_COPY as COPY } from '@tubutree/app-core/marketplace-photo-claim-copy';
import { Button } from '@/components/mini/button';
import { Card } from '@/components/mini/card';
import { Chip } from '@/components/mini/chip';
import { Icon } from '@/components/mini/icon';
import { Text } from '@/components/mini/text';
import { EvidenceUpload } from '@/components/evidence-upload';
import { coreHttp } from '@/lib/core-http';
import { actionErrorText } from '@/lib/error-text';
import { TURNSTILE_ACTION_PHOTO_CLAIM, TURNSTILE_FAILED, useTurnstile } from '../dang-nhap/use-turnstile';

/**
 * R52: mã đơn sàn chưa có trên hệ thống (sàn chưa nối Pancake): khách chọn sàn, thêm 1–3 ảnh đơn (trình duyệt nén JPEG như ảnh minh chứng đổi trả)
 * rồi gửi. `phone` có = khách chưa đăng nhập (gửi kèm SĐT đã nhập ở bước quét).
 */
export function PhotoClaimStep({ code, phone, lead }: { code: string; phone?: string | null; lead?: string }) {
  const [channel, setChannel] = useState<ExternalPhotoChannel | ''>('');
  const [photos, setPhotos] = useState<string[]>([]);
  const [photosBusy, setPhotosBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<SubmitExternalPhotoClaimResponse | null>(null);
  const sending = useRef(false);
  // R61 E3: khách chưa đăng nhập qua ô chống spam Cloudflare khi máy chủ bật (khoá null thì không tải script).
  const cfgQ = useQuery({ ...publicConfigQuery(coreHttp), staleTime: 5 * 60_000, retry: false, enabled: !!phone });
  const captcha = useTurnstile(phone ? (cfgQ.data?.turnstileSiteKey ?? null) : null, TURNSTILE_ACTION_PHOTO_CLAIM);

  const send = useMutation({
    mutationFn: (v: { channel: ExternalPhotoChannel; captchaToken: string | null }) =>
      submitExternalPhotoClaim(coreHttp, { code, channel: v.channel, photos, ...(phone ? { phone, captchaToken: v.captchaToken } : {}) }),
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
      let captchaToken: string | null = null;
      try {
        captchaToken = await captcha.getToken();
      } catch (e) {
        return setError(e instanceof Error && e.message ? e.message : TURNSTILE_FAILED);
      }
      await send.mutateAsync({ channel, captchaToken });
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
        {lead && (
          <Text variant="body-sm" tone="secondary" as="p" style={{ marginTop: 'var(--space-inline-xs)' }} data-testid="photo-claim-lead">
            {lead}
          </Text>
        )}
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
            maxDataUrlLength={EXTERNAL_PHOTO_MAX_DATA_URL_LENGTH}
            disabled={send.isPending}
            onBusyChange={setPhotosBusy}
            label={COPY.photosLabel}
            hint={COPY.photosHint}
          />
        </div>
        {captcha.enabled && <div ref={captcha.containerRef} data-testid="turnstile-box" className="mt-2 w-full empty:hidden" />}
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
