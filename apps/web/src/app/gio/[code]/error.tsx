'use client';

import { ERROR_GENERIC } from '@tubutree/app-core/error-generic';
import { SegmentError } from '@/components/segment-error';

export default function Error(props: { error: Error & { digest?: string }; reset: () => void }) {
  return <SegmentError {...props} message={ERROR_GENERIC} />;
}
