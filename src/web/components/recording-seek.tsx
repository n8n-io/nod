import type { ReactNode } from 'react';
import { Slider } from '../ui/slider';
import './recording-seek.css';

export default function RecordingSeek({
  current,
  duration,
  disabled,
  label,
  onSeek,
  children,
}: {
  current: number;
  duration: number;
  disabled: boolean;
  label: string;
  onSeek(value: number): void;
  children: ReactNode;
}) {
  return (
    <Slider
      className="recording-preview-position"
      controlClassName="recording-preview-seek"
      label="Seek recording"
      valueText={label}
      value={Math.min(current, duration)}
      max={duration || 1}
      step={0.05}
      disabled={disabled}
      onValueChange={onSeek}
    >
      {children}
    </Slider>
  );
}
