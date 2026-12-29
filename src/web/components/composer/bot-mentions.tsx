import { useContext, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChatBots, type Bot } from '../../lib/bots';
import { BotAvatar } from '../bot-avatar';
import type { ChatEditor } from './editor';
import './bot-mentions.css';

export function MentionPicker({ editor }: { editor: ChatEditor }) {
  const bots = useContext(ChatBots);
  const [menu, setMenu] = useState<{
    items: Bot[];
    left: number;
    bottom: number;
    length: number;
    index: number;
  }>();
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    function update() {
      const match = /(?:^|\s|\()@([^@\n]{0,40})$/u.exec(editor.before() ?? '');
      if (!match) return setMenu(undefined);
      const query = match[1].toLowerCase();
      const items = bots.filter((b) => `${b.name} ${b.job}`.toLowerCase().includes(query));
      if (!items.length) return setMenu(undefined);
      const { left, top } = editor.caret();
      setMenu({
        items,
        index: 0,
        length: match[1].length + 1,
        left: Math.max(12, Math.min(left, window.innerWidth - 312)),
        bottom: window.innerHeight - top + 8,
      });
    }
    const close = () => setMenu(undefined);
    update();
    const released = [
      editor.on('selection', update),
      editor.on('update', update),
      editor.on('blur', close),
    ];
    window.addEventListener('resize', close);
    return () => {
      for (const release of released) release();
      window.removeEventListener('resize', close);
    };
  }, [editor, bots]);
  function pick(bot: Bot) {
    if (!menu) return;
    editor.mention(menu.length, bot);
    setMenu(undefined);
  }
  useEffect(() => {
    if (!menu) return;
    list.current?.children[menu.index]?.scrollIntoView({ block: 'nearest' });
    function key(event: KeyboardEvent) {
      if (
        !menu ||
        event.isComposing ||
        !['Enter', 'Tab', 'ArrowDown', 'ArrowUp', 'Escape'].includes(event.key)
      )
        return;
      event.stopImmediatePropagation();
      event.preventDefault();
      if (event.key === 'Escape') return setMenu(undefined);
      if (event.key === 'Enter' || event.key === 'Tab') return pick(menu.items[menu.index]);
      setMenu({
        ...menu,
        index:
          (menu.index + (event.key === 'ArrowDown' ? 1 : -1) + menu.items.length) %
          menu.items.length,
      });
    }
    const { dom } = editor;
    dom.addEventListener('keydown', key, true);
    return () => dom.removeEventListener('keydown', key, true);
  }, [editor, menu]);
  return (
    menu &&
    createPortal(
      <div
        ref={list}
        role="listbox"
        aria-label="Mention a Nod"
        className="menu bot-mention-list"
        style={{ left: menu.left, bottom: menu.bottom }}
      >
        {menu.items.map((bot, i) => (
          <button
            key={bot.id}
            type="button"
            role="option"
            className="menu-item"
            aria-selected={menu.index === i}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => pick(bot)}
          >
            <BotAvatar avatar={bot.avatar} name={bot.name} size="sm" paused />
            <span>
              <strong>{bot.name}</strong>
              {bot.job && <small>{bot.job}</small>}
            </span>
          </button>
        ))}
      </div>,
      document.body,
    )
  );
}
