import { useState } from 'react';
import {
  changedLines,
  skillDescriptionChars,
  skillTitle,
  type AddedSkillPreview,
} from '../../shared/memory';
import { cn } from '../lib/utils';
import { Button, Notice } from './ui';

export const skillSource = (source: string) =>
  /^(~\/|https?:)/.test(source) ? `From ${source}` : source;

export function SkillDescription({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const long = text.length > skillDescriptionChars;
  return (
    <>
      <p className={cn('memory-meta', long && !open && 'memory-skill-description')}>{text}</p>
      {long && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="memory-skill-more"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {open ? 'Show less' : 'Show more'}
        </Button>
      )}
    </>
  );
}

export function AddedSkillReview({
  preview,
  source = true,
}: {
  preview: AddedSkillPreview;
  source?: boolean;
}) {
  const replaces = preview.replaces;
  const diff = replaces ? changedLines(replaces.body, preview.body) : null;
  return (
    <>
      <h4 className="memory-text">{skillTitle(preview.name)}</h4>
      <SkillDescription text={preview.description} />
      {source && <p className="memory-meta">{skillSource(preview.source)}</p>}
      {replaces && (
        <div className="memory-skill-changes">
          <p className="memory-meta">
            {replaces.source === preview.source
              ? 'This replaces the skill you added. What changed:'
              : `This replaces the skill you added from ${replaces.source}. What changed:`}
          </p>
          {replaces.description !== preview.description && (
            <p className="memory-meta">When to use it was: {replaces.description}</p>
          )}
          {replaces.body !== preview.body &&
            (diff === null ? (
              <p className="memory-meta">
                This skill is too long to list changed lines. Check the new version below.
              </p>
            ) : (
              diff.length > 0 && (
                <pre className="memory-skill-body">
                  {diff.map((line, index) => (
                    <span key={index} className={`memory-skill-${line.kind}`}>
                      {line.kind === 'added' ? '+ ' : '− '}
                      {line.text}
                      {'\n'}
                    </span>
                  ))}
                </pre>
              )
            ))}
        </div>
      )}
      {preview.warnings.map((warning) => (
        <Notice key={warning}>{warning}</Notice>
      ))}
      {preview.leftOut.length > 0 && (
        <p className="memory-meta">Left out: {preview.leftOut.join('; ')}.</p>
      )}
      {preview.notes.map((note) => (
        <p key={note} className="memory-meta">
          {note}
        </p>
      ))}
      {replaces && <p className="memory-meta">The new version:</p>}
      <pre className="memory-skill-body">{preview.body}</pre>
      <p className="memory-meta">
        Nod reads this skill before a matching task. It can’t act on it without your OK.
      </p>
    </>
  );
}
