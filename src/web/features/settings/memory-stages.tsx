import { Toggle } from '@base-ui/react/toggle';
import { ToggleGroup } from '@base-ui/react/toggle-group';
import { Tooltip } from '../../ui/tooltip';
import { skillStages, type Stage } from './memory-stage';
import { MemoryMark } from './memory-mark';

export function Stages({
  counts,
  selected,
  onSelect,
  disabled,
}: {
  counts: Record<Stage, number>;
  selected: Stage | null;
  onSelect(stage: Stage | null): void;
  disabled?: boolean;
}) {
  return (
    <ToggleGroup
      className="memory-stages"
      aria-label="Filter by status"
      value={[selected ?? 'skills']}
      disabled={disabled}
      onValueChange={([value]) => onSelect(value ?? null)}
    >
      {skillStages.map((stage) => (
        <Tooltip key={stage.id} content={stage.hint}>
          <Toggle value={stage.id} className="memory-stage">
            <MemoryMark stage={stage.id} />
            {stage.label}
            <span className="memory-stage-count">{counts[stage.id]}</span>
          </Toggle>
        </Tooltip>
      ))}
    </ToggleGroup>
  );
}
