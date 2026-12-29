import { useState } from 'react';
import { Page, useSnackbar, useNavigate, useParams } from 'zmp-ui';
import { useSmartNavigate } from '../lib/smart-nav';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useLockedMutation } from '../components/game/use-locked-mutation';
import { PlayCircle, FileText, CheckCircle2, BookOpen } from 'lucide-react';
import {
  fetchCourses,
  fetchCourse,
  completeLesson,
  type AcademyCourseSummary,
  type AcademyCourseDetail,
} from '../services/academy-api';
import { getErrorMessage, getLoadErrorMessage, isStaleStateError } from '../services/api';
import { settleWithin } from '../utils/settle-within';
import { EmptyState, ErrorState } from '../components/ui/empty-state';
import { Skeleton } from '../components/ui/skeleton';
import { SessionUnavailable } from '../components/ui/auth-gate';
import { Button } from '../components/ui/button';
import { Card } from '../components/ui/card';
import { Icon } from '../components/ui/icon';
import { ListRow } from '../components/ui/list-row';
import { PageHeader } from '../components/ui/page-header';
import { ProgressBar } from '../components/ui/progress-bar';
import { Heading, Text } from '../components/ui/text';
import { haptic } from '../utils/haptic';
import { viAcademy } from '../i18n/vi-affiliate';
import { canUseAcademy } from '@tubutree/app-core/academy-access';
import { useAuthStore } from '../store/auth';
import { useAuthPhase } from '../hooks/use-auth-phase';
import { isDirectVideoUrl } from '../utils/video-url';
import { isHttpError } from '../services/http';

/** API chỉ mở cho CTV/đại lý/nhân viên: khách thường vào thẳng link thì được chỉ đường, Thử lại không đổi được kết quả. */
function isForbidden(e: unknown): boolean {
  return isHttpError(e) && e.response?.status === 403;
}

function CtvOnlyNotice() {
  const goSmart = useSmartNavigate();
  return (
    <Card padding={16}>
      <div style={{ textAlign: 'center' }}>
        <Heading variant="title-sm" as="h2">{viAcademy.ctvOnlyTitle}</Heading>
        <Text variant="body-sm" tone="secondary" as="div" style={{ marginTop: 'var(--space-inline-xs)' }}>
          {viAcademy.ctvOnlyBody}
        </Text>
        <Button onPress={() => goSmart('/affiliate')} style={{ marginTop: 'var(--space-stack-md)' }}>
          {viAcademy.ctvOnlyCta}
        </Button>
      </div>
    </Card>
  );
}

export default function AcademyPage() {
  // Khoá đang mở nằm trên URL, KHÔNG phải state cục bộ: trước đây back của Zalo thoát thẳng
  // khỏi Học viện thay vì quay về danh sách, và không có cách nào gửi link tới một khoá.
  const { courseId } = useParams<{ courseId?: string }>();
  const navigate = useNavigate();
  const goSmart = useSmartNavigate();

  return (
    <Page style={{ background: 'var(--color-bg-canvas)' }}>
      <PageHeader title={viAcademy.title} subtitle={courseId ? undefined : viAcademy.subtitle} />
      {courseId ? (
        <CourseDetail courseId={courseId} />
      ) : (
        <CourseList onOpen={(id) => navigate(`/academy/${id}`)} onBackToCtv={() => goSmart('/affiliate')} />
      )}
    </Page>
  );
}

function CourseList({ onOpen, onBackToCtv }: { onOpen: (id: string) => void; onBackToCtv: () => void }) {
  // Vai trò khách thường biết trước từ phiên: không gọi API chỉ để nhận 403.
  const allowed = useAuthStore((s) => canUseAcademy(s.user?.role));
  const phase = useAuthPhase();
  const q = useQuery({ queryKey: ['academy-courses'], queryFn: fetchCourses, enabled: allowed });
  const waitingForRole = !allowed && phase === 'loading';

  return (
    <div style={{ padding: 16 }}>
      {waitingForRole || (allowed && q.isLoading) ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <Skeleton height={92} radius="var(--radius-card)" />
          <Skeleton height={92} radius="var(--radius-card)" />
        </div>
      ) : !allowed && phase === 'unavailable' ? (
        <SessionUnavailable variant="inline" />
      ) : !allowed || (q.isError && isForbidden(q.error)) ? (
        <CtvOnlyNotice />
      ) : q.isError ? (
        <ErrorState message={getLoadErrorMessage(q.error)} onRetry={() => q.refetch()} />
      ) : q.data && q.data.length > 0 ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {q.data.map((c) => (
            <CourseCard key={c.id} course={c} onOpen={() => onOpen(c.id)} />
          ))}
        </div>
      ) : (
        <EmptyState art="sprout" heading={viAcademy.empty} body={viAcademy.emptyBody} ctaLabel={viAcademy.backToCtv} onCta={onBackToCtv} />
      )}
    </div>
  );
}

const ellipsis = { display: 'block', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } as const;

function CourseCard({ course, onOpen }: { course: AcademyCourseSummary; onOpen: () => void }) {
  const pct = course.lessonCount > 0 ? Math.round((course.completedCount / course.lessonCount) * 100) : 0;
  // Ảnh bìa chết (404, hết hạn) thì về biểu tượng sách như khoá không có ảnh, không để biểu tượng ảnh vỡ trong ô 64px.
  // Nhớ đúng URL đã lỗi (không phải cờ chung): admin sửa ảnh bìa rồi làm mới thì thẻ cùng id vẽ lại ảnh mới.
  const [failedCover, setFailedCover] = useState<string | null>(null);

  return (
    <Card padding={0}>
      <ListRow
        icon={
          <div
            style={{
              width: 64,
              height: 64,
              borderRadius: 'var(--radius-control)',
              overflow: 'hidden',
              background: 'var(--color-action-secondary-bg)',
              flexShrink: 0,
              display: 'grid',
              placeItems: 'center',
            }}
          >
            {course.coverUrl && course.coverUrl !== failedCover ? (
              <img src={course.coverUrl} alt="" loading="lazy" decoding="async" onError={() => setFailedCover(course.coverUrl)} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
            ) : (
              <Icon icon={BookOpen} size="lg" tone="brand" />
            )}
          </div>
        }
        title={<span style={ellipsis}>{course.title}</span>}
        subtitle={
          <>
            {course.description && <span style={ellipsis}>{course.description}</span>}
            <div style={{ margin: '8px 0 4px' }}>
              <ProgressBar value={pct} max={100} ariaLabel={`${course.title}: tiến độ khoá học`} />
            </div>
            {course.isCompleted ? (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <Icon icon={CheckCircle2} size="sm" tone="brand" />
                {viAcademy.completed}
              </span>
            ) : (
              <span>{viAcademy.progress(course.completedCount, course.lessonCount)}</span>
            )}
          </>
        }
        onPress={onOpen}
        style={{ padding: 12 }}
      />
    </Card>
  );
}

function CourseDetail({ courseId }: { courseId: string }) {
  const { openSnackbar } = useSnackbar();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['academy-course', courseId], queryFn: () => fetchCourse(courseId) });

  const complete = useLockedMutation(
    {
      mutationFn: (lessonId: string) => completeLesson(lessonId),
      onSuccess: () => {
        haptic('medium');
        openSnackbar({ text: viAcademy.markDoneOk, type: 'success' });
        void qc.invalidateQueries({ queryKey: ['academy-course', courseId] });
        void qc.invalidateQueries({ queryKey: ['academy-courses'] });
      },
      // Lỗi hiện tại chỗ qua `failure`. Máy chủ từ chối vì bài/khoá đã đổi (400/404/409) thì tải lại và giữ khoá tới khi dữ liệu về (tối đa `settleWithin`); mất mạng, 401, 5xx nhả ngay.
      onError: (e) => {
        if (!isStaleStateError(e)) return undefined;
        return settleWithin(
          Promise.all([
            qc.invalidateQueries({ queryKey: ['academy-course', courseId] }),
            qc.invalidateQueries({ queryKey: ['academy-courses'] }),
          ]),
        );
      },
    },
  );

  return (
    <div style={{ padding: 16 }}>
      {q.isLoading ? (
        <Skeleton height={200} radius="var(--radius-card)" />
      ) : q.isError && isForbidden(q.error) ? (
        <CtvOnlyNotice />
      ) : q.isError ? (
        <ErrorState message={getLoadErrorMessage(q.error)} onRetry={() => q.refetch()} />
      ) : q.data ? (
        <CourseDetailBody
          course={q.data}
          onComplete={(id) => complete.mutate(id)}
          completingId={complete.isPending ? complete.variables : undefined}
          failure={complete.isError && complete.variables ? { lessonId: complete.variables, message: getErrorMessage(complete.error), key: complete.submittedAt } : undefined}
        />
      ) : null}
    </div>
  );
}

function CourseDetailBody({
  course,
  onComplete,
  completingId,
  failure,
}: {
  course: AcademyCourseDetail;
  onComplete: (lessonId: string) => void;
  completingId: string | undefined;
  failure?: { lessonId: string; message: string; key: number };
}) {
  const goSmart = useSmartNavigate();
  return (
    <div>
      <Heading variant="title-md" as="h2">{course.title}</Heading>
      {course.description && (
        <Text variant="body-sm" tone="secondary" as="div" style={{ marginTop: 4 }}>
          {course.description}
        </Text>
      )}

      <div style={{ marginTop: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
        {course.lessons.length === 0 && (
          <EmptyState art="leaf" heading={viAcademy.noLessons} ctaLabel={viAcademy.backToList} onCta={() => goSmart('/academy')} />
        )}
        {course.lessons.map((lesson, i) => {
          const done = course.completedLessonIds.includes(lesson.id);
          return (
            <Card key={lesson.id} padding={12}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Icon icon={lesson.contentType === 'VIDEO' ? PlayCircle : FileText} size="md" tone="brand" />
                <Text variant="body-md" as="div" style={{ flex: 1, fontWeight: 600 }}>
                  {i + 1}. {lesson.title}
                </Text>
                {done && <Icon icon={CheckCircle2} size="md" tone="brand" />}
              </div>

              {lesson.contentType === 'VIDEO' && lesson.videoUrl && (
                <div style={{ marginTop: 8 }}>
                  {isDirectVideoUrl(lesson.videoUrl) ? (
                    <video
                      src={lesson.videoUrl}
                      controls
                      playsInline
                      preload="metadata"
                      aria-label={lesson.title}
                      style={{ width: '100%', borderRadius: 'var(--radius-media)', background: 'var(--stone-900)' }}
                    />
                  ) : (
                    <Text variant="body-sm" tone="secondary" as="div">
                      {viAcademy.videoOnWeb}
                    </Text>
                  )}
                </div>
              )}
              {lesson.contentType === 'ARTICLE' && lesson.body && (
                <Text variant="body-sm" tone="secondary" as="div" style={{ marginTop: 8, whiteSpace: 'pre-line' }}>
                  {lesson.body}
                </Text>
              )}

              {/* Khoá nút các bài khác khi một bài đang gửi; bài đang gửi giữ loading để Button chặn bấm đôi và vẫn hiện vòng quay. */}
              <Button
                variant={done ? 'secondary' : 'primary'}
                disabled={done || (completingId !== undefined && completingId !== lesson.id)}
                loading={completingId === lesson.id}
                icon={done ? CheckCircle2 : undefined}
                onPress={() => onComplete(lesson.id)}
                style={{ marginTop: 10 }}
              >
                {done ? viAcademy.alreadyDone : viAcademy.markDone}
              </Button>
              {failure?.lessonId === lesson.id && (
                <div key={failure.key} role="alert" style={{ marginTop: 'var(--space-stack-xs)' }}>
                  <Text variant="body-sm" tone="danger">{failure.message}</Text>
                </div>
              )}
            </Card>
          );
        })}
      </div>
    </div>
  );
}
