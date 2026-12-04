import type { ProjectDocument } from '../contracts/project-schema.contract';

export interface PostEditValidationIssue {
  issueCode: string;
  trackId: string;
  timeSeconds: number;
  messageFa: string;
}

export interface PostEditValidationResult {
  valid: boolean;
  isValid: boolean;
  errors: string[];
  issues: PostEditValidationIssue[];
}

export class PostEditValidationEngine {
  public static validateProjectTimeline(doc: ProjectDocument): PostEditValidationResult {
    const errors: string[] = [];
    const issues: PostEditValidationIssue[] = [];
    for (const track of doc.tracks) {
      let prevEnd = -1;
      for (const clip of track.clips) {
        if (clip.timelineRange.end <= clip.timelineRange.start) {
          const msg = `Clip ${clip.id} has non-positive timeline range.`;
          errors.push(msg);
          issues.push({
            issueCode: 'ORPHAN_MICRO_SLIVER_CLIP',
            trackId: track.id,
            timeSeconds: Number((clip.timelineRange.start / 705_600_000).toFixed(3)),
            messageFa: `کلیپ ${clip.id} طول معتبر ندارد.`,
          });
        }
        if (clip.timelineRange.start < prevEnd) {
          const msg = `Clip ${clip.id} overlaps previous clip on track ${track.id}.`;
          errors.push(msg);
          issues.push({
            issueCode: 'OVERLAPPING_TIMELINE_CLIPS',
            trackId: track.id,
            timeSeconds: Number((clip.timelineRange.start / 705_600_000).toFixed(3)),
            messageFa: `هم‌پوشانی کلیپ ${clip.id} با کلیپ قبلی روی ترک ${track.id}.`,
          });
        }
        prevEnd = clip.timelineRange.end;
      }
    }
    const valid = errors.length === 0;
    return { valid, isValid: valid, errors, issues };
  }
}
