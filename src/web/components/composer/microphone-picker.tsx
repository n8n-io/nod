import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Recorder } from './use-voice';
import { CircleNotchIcon, MicrophoneIcon } from '../../ui/common-icons';
import { ActionMenuItem, ActionMenuPopup, ActionMenuRadioItem } from '../../ui/action-menu';
import { ContextMenu, Menu } from '../../ui/menu';
import { Popover } from '../../ui/popover';
import './microphone-picker.css';

export function MicrophonePicker({
  recorder,
  disabled,
  children,
  setup,
  setupOpen,
  onSetupOpenChange,
}: {
  recorder: Recorder;
  disabled: boolean;
  children: ReactNode;
  setup: ReactNode;
  setupOpen: boolean;
  onSetupOpenChange(open: boolean): void;
}) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLDivElement>(null);
  const selected = recorder.microphones.find((device) => device.deviceId === recorder.microphoneId);
  function changeOpen(value: boolean) {
    if (value && disabled) return;
    setOpen(value);
    if (value) {
      onSetupOpenChange(false);
      void recorder.refreshMicrophones();
    } else recorder.cancelMicrophoneDiscovery();
  }
  useEffect(() => {
    if (disabled || setupOpen) changeOpen(false);
  }, [disabled, setupOpen]);
  return (
    <>
      <ContextMenu.Root open={open} onOpenChange={changeOpen} disabled={disabled}>
        <ContextMenu.Trigger
          ref={anchor}
          className="composer-microphone"
          onKeyDown={(event) => {
            if (
              event.key === 'ContextMenu' ||
              (event.shiftKey && event.key === 'F10') ||
              (event.altKey && event.key === 'ArrowDown')
            ) {
              event.preventDefault();
              changeOpen(true);
            }
          }}
        >
          {children}
        </ContextMenu.Trigger>
        <ActionMenuPopup
          label="Microphone"
          className="microphone-picker"
          anchor={anchor}
          side="top"
          data-analytics-private
        >
          <p className="microphone-picker-heading">Microphone</p>
          {recorder.microphoneAccess ? (
            <Menu.RadioGroup
              value={selected?.deviceId ?? ''}
              onValueChange={recorder.selectMicrophone}
            >
              <ActionMenuRadioItem value="" aria-label="System default">
                <span className="microphone-label">System default</span>
              </ActionMenuRadioItem>
              {recorder.microphones.map((device, index) => {
                const label = device.label || `Microphone ${index + 1}`;
                return (
                  <ActionMenuRadioItem
                    key={device.deviceId}
                    value={device.deviceId}
                    aria-label={label}
                  >
                    <span className="microphone-label">{label}</span>
                  </ActionMenuRadioItem>
                );
              })}
            </Menu.RadioGroup>
          ) : (
            <ActionMenuItem
              aria-label="Allow microphone access"
              closeOnClick={false}
              disabled={recorder.discovering}
              onClick={() => void recorder.discoverMicrophones()}
            >
              {recorder.discovering ? (
                <CircleNotchIcon size="sm" className="spin" />
              ) : (
                <MicrophoneIcon size="sm" />
              )}
              {recorder.discovering ? 'Waiting for permission…' : 'Allow microphone access'}
            </ActionMenuItem>
          )}
          {recorder.microphoneFailure && <p role="alert">{recorder.microphoneFailure}</p>}
        </ActionMenuPopup>
      </ContextMenu.Root>
      <Popover.Root open={setupOpen} onOpenChange={onSetupOpenChange}>
        <Popover.Portal>
          <Popover.Positioner
            anchor={anchor}
            align="end"
            side="top"
            sideOffset={8}
            collisionPadding={12}
          >
            <Popover.Popup
              className="microphone-setup"
              data-analytics-private
              aria-label="Audio messages"
            >
              {setup}
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>
    </>
  );
}
