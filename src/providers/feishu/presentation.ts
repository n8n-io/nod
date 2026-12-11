import { appPagePath, appPageUrl } from '../../shared/app-links.ts';
import {
  compareColumn,
  flightItems,
  mapLocationUrl,
  type Presentation,
} from '../../shared/presentation.ts';
import type { FeishuLocale } from './cards.ts';

type Element = Record<string, unknown>;
type Of<T extends Presentation['type']> = Extract<Presentation, { type: T }>;
type Item = Of<'items'>['items'][number];
type Tone = 'new' | 'waiting' | 'done' | 'failed';
type Theme = {
  template: string;
  token: string;
  subtitle?: string;
  tags?: Array<[string, string]>;
  wide?: true;
};

const labels = {
  recommended: { zh: '推荐', en: 'Recommended' },
  open: { zh: '查看详情', en: 'Open' },
  openShort: { zh: '查看 ›', en: 'Open ›' },
  map: { zh: '地图', en: 'Map' },
  sources: { zh: '来源', en: 'Sources' },
  total: { zh: '合计', en: 'Total' },
  top: { zh: '最大', en: 'Top' },
  average: { zh: '平均', en: 'Average' },
  direct: { zh: '直达', en: 'Direct' },
  via: { zh: '经', en: 'via' },
  clash: { zh: '冲突', en: 'Clash' },
  from: { zh: '发件人', en: 'From' },
  to: { zh: '收件人', en: 'To' },
  cc: { zh: '抄送', en: 'Cc' },
  attachments: { zh: '附件', en: 'Attachments' },
  app: { zh: '应用', en: 'the app' },
  unsent: { zh: '这封邮件还没有发送', en: 'This message has not been sent' },
  reviews: { zh: '条评价', en: 'reviews' },
  viewBooking: { zh: '查看预订', en: 'View booking' },
  viewOption: { zh: '查看这个备选', en: 'View this option' },
  available: { zh: '可选', en: 'Available' },
  taken: { zh: '已占', en: 'Taken' },
} satisfies Record<string, Record<FeishuLocale, string>>;

const drafts = {
  draft: [{ zh: '草稿 · 未发送', en: 'Draft · not sent' }, 'orange'],
  sent: [{ zh: '已发送', en: 'Sent' }, 'green'],
  scheduled: [{ zh: '已定时', en: 'Scheduled' }, 'blue'],
} as const;

const bookings = {
  option: [{ zh: '备选', en: 'Option' }, 'neutral'],
  pending: [{ zh: '待确认', en: 'Pending' }, 'orange'],
  confirmed: [{ zh: '已确认', en: 'Confirmed' }, 'green'],
  cancelled: [{ zh: '已取消', en: 'Cancelled' }, 'red'],
} as const;

const tones: Record<Tone, string> = {
  new: 'blue',
  waiting: 'orange',
  done: 'green',
  failed: 'red',
};

const special = /[&<>*_~[\]`|#\\]/g;

function escape(text: string) {
  return text.replace(special, (char) => `&#${char.codePointAt(0)};`);
}

function href(url: string) {
  return url.replace(/[()\s]/g, (char) => encodeURIComponent(char));
}

const md = (content: string, extra: Element = {}): Element => ({
  tag: 'markdown',
  content,
  ...extra,
});
const hr: Element = { tag: 'hr' };
const grey = (text: string) => `<font color='grey'>${text}</font>`;
const tag = (text: string, color = 'neutral') =>
  `<text_tag color='${color}'>${escape(text)}</text_tag>`;
const icon = (token: string, color?: string) => ({
  tag: 'standard_icon',
  token,
  ...(color ? { color } : {}),
});
const plain = (content: string) => ({ tag: 'plain_text', content });

function block(elements: Element[] | string, background: string): Element {
  return {
    tag: 'column_set',
    flex_mode: 'none',
    background_style: background,
    columns: [
      {
        tag: 'column',
        width: 'weighted',
        weight: 1,
        vertical_align: 'top',
        background_style: background,
        padding: '12px 14px 12px 14px',
        vertical_spacing: '6px',
        elements: typeof elements === 'string' ? [md(elements)] : elements,
      },
    ],
  };
}

const highlight = (content: string) => block(content, 'yellow-50');

function stats(list: Array<{ label: string; value: string; sub?: string }>): Element {
  return {
    tag: 'column_set',
    flex_mode: list.length === 2 ? 'bisect' : list.length === 3 ? 'trisect' : 'none',
    horizontal_spacing: '8px',
    columns: list.map((stat) => ({
      tag: 'column',
      width: 'weighted',
      weight: 1,
      vertical_align: 'top',
      background_style: 'grey-50',
      padding: '10px 12px 10px 12px',
      vertical_spacing: '2px',
      elements: [
        md(grey(escape(stat.label)), { text_size: 'notation' }),
        md(`**${escape(stat.value)}**`, { text_size: 'xx-large' }),
        ...(stat.sub ? [md(grey(escape(stat.sub)), { text_size: 'notation' })] : []),
      ],
    })),
  };
}

function action(label: string, url: string, primary = false): Element {
  return {
    tag: 'button',
    text: plain(label),
    type: primary ? 'primary_filled' : 'default',
    width: 'fill',
    size: 'medium',
    behaviors: [{ type: 'open_url', default_url: url }],
  };
}

function panel(
  id: string,
  title: string,
  elements: Element[],
  options: { expanded?: boolean; background?: string } = {},
): Element {
  return {
    tag: 'collapsible_panel',
    element_id: id,
    expanded: options.expanded ?? false,
    ...(options.background ? { background_color: options.background } : {}),
    header: {
      title: md(title),
      vertical_align: 'center',
      padding: '4px 0px 4px 4px',
      icon: { ...icon('down-small-ccm_outlined', 'grey'), size: '16px 16px' },
      icon_position: 'right',
      icon_expanded_angle: -180,
    },
    border: {
      color: options.background ? options.background.replace('-50', '') : 'grey',
      corner_radius: '8px',
    },
    padding: '8px 12px 12px 12px',
    vertical_spacing: '8px',
    elements,
  };
}

function tile(elements: Element[], url: string | undefined, background: string): Element {
  if (!url) return block(elements, background);
  return {
    tag: 'interactive_container',
    width: 'fill',
    background_style: background,
    has_border: false,
    corner_radius: '8px',
    padding: '10px 12px 10px 12px',
    vertical_spacing: '4px',
    behaviors: [{ type: 'open_url', default_url: url }],
    elements,
  };
}

function rows(elements: Element[], size: number): Element[] {
  const out: Element[] = [];
  for (let index = 0; index < elements.length; index += size) {
    const row = elements.slice(index, index + size);
    out.push({
      tag: 'column_set',
      flex_mode: 'none',
      horizontal_spacing: '8px',
      columns: Array.from({ length: size }, (_, column) => ({
        tag: 'column',
        width: 'weighted',
        weight: 1,
        elements: row[column] ? [row[column]] : [],
      })),
    });
  }
  return out;
}

function routeBar(route: NonNullable<Item['route']>, locale: FeishuLocale): Element {
  const middle = route.middle
    ? `${labels.via[locale]} ${route.middle.map(escape).join(', ')}`
    : labels.direct[locale];
  const end = (place: typeof route.from, align: 'left' | 'right') => [
    md(`**${escape(place.time ?? '')}**`, { text_size: 'xx-large', text_align: align }),
    md(grey(escape([place.place, place.note].filter(Boolean).join(' '))), { text_align: align }),
  ];
  return {
    tag: 'column_set',
    flex_mode: 'none',
    horizontal_spacing: '8px',
    columns: [
      { tag: 'column', width: 'weighted', weight: 2, elements: end(route.from, 'left') },
      {
        tag: 'column',
        width: 'weighted',
        weight: 3,
        vertical_align: 'center',
        elements: [
          md([grey(escape(route.duration ?? '')), grey('────── ›'), grey(middle)].join('\n'), {
            text_align: 'center',
            text_size: 'notation',
          }),
        ],
      },
      { tag: 'column', width: 'weighted', weight: 2, elements: end(route.to, 'right') },
    ],
  };
}

function itemBody(item: Item, locale: FeishuLocale): Element[] {
  const out: Element[] = [];
  const meta = [item.sub && grey(escape(item.sub)), ...(item.tags ?? []).map((t) => tag(t))];
  if (meta.some(Boolean)) out.push(md(meta.filter(Boolean).join('  ')));
  if (item.route) out.push(routeBar(item.route, locale));
  for (const stop of item.route?.stops ?? [])
    out.push(md(grey(escape([stop.label, stop.place, stop.detail].filter(Boolean).join(' · ')))));
  if (item.warning) out.push(md(`<font color='orange'>⚠️ ${escape(item.warning)}</font>`));
  if (item.detail) out.push(md(escape(item.detail)));
  for (const journey of item.journeys ?? []) {
    const lines = journey.legs.flatMap((leg, index) => [
      `${index + 1}. **${escape(leg.name)}**　${escape(
        `${[leg.from.time, leg.from.place].filter(Boolean).join(' ')} → ${[leg.to.time, leg.to.place].filter(Boolean).join(' ')}`,
      )}${leg.detail ? ` ${grey(escape(leg.detail))}` : ''}`,
      ...(leg.after ? [`　 ${grey(`↳ ${escape(leg.after)}`)}`] : []),
    ]);
    out.push(
      md(
        [
          `**${escape(journey.label)}**${journey.summary ? ` ${grey(escape(journey.summary))}` : ''}`,
          ...lines,
        ].join('\n'),
      ),
    );
  }
  if (item.facts)
    out.push(
      md(item.facts.map((fact) => `${grey(escape(fact.label))}　${escape(fact.value)}`).join('\n')),
    );
  if (item.url) out.push(action(labels.open[locale], item.url));
  else if (item.location) out.push(action(labels.map[locale], mapLocationUrl(item.location)));
  return out.length ? out : [md(grey('—'))];
}

function itemTitle(item: Item, index: number, ranked: boolean | undefined) {
  return [
    ranked ? `**${index + 1}.**` : '',
    `**${escape(item.title)}**`,
    item.badge && tag(item.badge, 'yellow'),
    item.status && tag(item.status.label, tones[item.status.tone]),
    item.value && `　**${escape(item.value)}**`,
    item.valueSub && grey(escape(item.valueSub)),
  ]
    .filter(Boolean)
    .join(' ');
}

function items(value: Of<'items'>, locale: FeishuLocale, flights: boolean) {
  const theme: Theme = flights
    ? { template: 'turquoise', token: 'calendar-tomorrow_outlined' }
    : { template: 'blue', token: 'list_outlined' };
  const main = flights ? 'turquoise-50' : 'blue-50';
  const label = value.label ? [md(`**${escape(value.label)}**`)] : [];
  if (value.layout === 'tiles')
    return {
      theme,
      elements: [
        ...label,
        ...rows(
          value.items.map((item) =>
            tile(
              [
                md(`**${escape(item.title)}**`),
                md(`**${escape(item.value ?? '')}**`, { text_size: 'xx-large' }),
                md(grey(escape(item.valueSub ?? item.sub ?? '')), { text_size: 'notation' }),
                md(item.badge ? tag(item.badge, 'yellow') : grey(labels.openShort[locale]), {
                  text_size: 'notation',
                }),
              ],
              item.url ?? (item.location ? mapLocationUrl(item.location) : undefined),
              main,
            ),
          ),
          value.items.length % 3 === 0 || value.items.length > 4 ? 3 : 2,
        ),
      ],
    };
  const pick = value.items.findIndex((item) => item.badge);
  const best = value.items[pick];
  return {
    theme,
    elements: [
      ...(best
        ? [
            highlight(
              `⭐ **${labels.recommended[locale]}: ${escape(best.title)}**${best.value ? `　${escape(best.value)}` : ''}${
                best.detail || best.sub ? `\n${escape(best.detail ?? best.sub!)}` : ''
              }`,
            ),
            hr,
          ]
        : []),
      ...label,
      ...value.items.map((item, index) =>
        panel(`card_item_${index}`, itemTitle(item, index, value.ranked), itemBody(item, locale), {
          expanded: index === Math.max(pick, 0),
          ...(index === pick ? { background: main } : {}),
        }),
      ),
    ],
  };
}

function facts(value: Of<'facts'>, locale: FeishuLocale) {
  const tone = value.status?.tone;
  const done = tone === 'done';
  const url = value.action
    ? (() => {
        const path = appPagePath(value.action.url);
        return path ? appPageUrl(path) : value.action.url;
      })()
    : undefined;
  return {
    theme: {
      template: tone ? (tone === 'new' || tone === 'waiting' ? 'blue' : tones[tone]) : 'blue',
      token: done ? 'succeed_filled' : 'info_filled',
      ...(value.status
        ? { tags: [[value.status.label, 'neutral']] as Array<[string, string]> }
        : {}),
    },
    elements: [
      ...(value.reference
        ? [
            block(
              `${done ? '✅' : '📌'} ${grey(escape(value.reference.label))}　**${escape(value.reference.value)}**`,
              done ? 'green-50' : 'blue-50',
            ),
          ]
        : []),
      ...(value.stats ? [stats(value.stats)] : []),
      ...(value.items?.length
        ? [
            hr,
            md(
              value.items
                .map(
                  (item) =>
                    `${grey(escape(item.label))}　${item.strong ? `**${escape(item.value)}**` : escape(item.value)}`,
                )
                .join('\n'),
            ),
          ]
        : []),
      ...(url ? [hr, action(value.action!.label ?? labels.open[locale], url, true)] : []),
    ],
  };
}

function compare(value: Of<'compare'>, locale: FeishuLocale) {
  const columns = value.columns.map(compareColumn);
  const rows = [
    ...(columns.some((column) => column.sub)
      ? [
          {
            label: '',
            ...Object.fromEntries(
              columns.map((column, index) => [`c${index}`, `**${escape(column.sub ?? '')}**`]),
            ),
          },
        ]
      : []),
    ...value.rows.map((row) => ({
      label: grey(escape(row.label)),
      ...Object.fromEntries(
        row.values.map((cell, index) => [
          `c${index}`,
          index === row.best ? `**${escape(cell)}** ✓` : escape(cell),
        ]),
      ),
    })),
  ];
  const winner = value.winner === undefined ? undefined : columns[value.winner];
  return {
    theme: { template: 'indigo', token: 'sheet-table_outlined', wide: true } as Theme,
    elements: [
      ...(value.verdict ? [highlight(`🏆 **${escape(value.verdict)}**`)] : []),
      {
        tag: 'table',
        element_id: 'card_compare',
        page_size: Math.min(10, rows.length),
        row_height: 'auto',
        freeze_first_column: true,
        header_style: {
          text_align: 'left',
          text_size: 'normal',
          background_style: 'grey',
          bold: true,
          lines: 1,
        },
        columns: [
          { name: 'label', display_name: ' ', data_type: 'lark_md', width: '96px' },
          ...columns.map((column, index) => ({
            name: `c${index}`,
            display_name: `${index === value.winner ? '⭐ ' : ''}${column.label}`,
            data_type: 'lark_md',
          })),
        ],
        rows,
      },
      ...(columns.some((column) => column.url) ? [hr] : []),
      ...(winner?.url
        ? [action(`${labels.open[locale]} · ${winner.label}`, winner.url, true)]
        : []),
      ...columns
        .filter((column) => column.url && column !== winner)
        .map((column) => action(`${labels.open[locale]} · ${column.label}`, column.url!)),
    ],
  };
}

function chart(value: Of<'chart'>, locale: FeishuLocale) {
  const values = value.series.flatMap((series) =>
    series.points.map((point) => ({ x: point.label, y: point.value, s: series.label })),
  );
  const multi = value.series.length > 1;
  const unit = value.unit ? ` ${value.unit}` : '';
  const round = (number: number) => Number(number.toFixed(2)).toLocaleString();
  const spec =
    value.chart === 'pie' || value.chart === 'donut'
      ? {
          type: 'pie',
          data: [{ id: 'data', values }],
          categoryField: 'x',
          valueField: 'y',
          outerRadius: 0.85,
          innerRadius: value.chart === 'donut' ? 0.6 : 0,
          padAngle: 1,
          pie: { style: { cornerRadius: 4 } },
          label: { visible: true, position: 'outside' },
          legends: { visible: true, orient: 'right' },
        }
      : {
          type: value.chart,
          data: [{ id: 'data', values }],
          xField: value.chart === 'bar' && multi ? ['x', 's'] : 'x',
          yField: 'y',
          seriesField: multi ? 's' : 'x',
          ...(value.chart === 'bar'
            ? { bar: { style: { cornerRadius: [6, 6, 0, 0] } }, barMaxWidth: 36 }
            : {
                point: { style: { size: 6 } },
                line: { style: { lineWidth: 3, curveType: 'monotone' } },
              }),
          legends: multi ? { visible: true, orient: 'top' } : { visible: false },
          axes: [
            {
              orient: 'bottom',
              ...(value.xLabel ? { title: { visible: true, text: value.xLabel } } : {}),
            },
            {
              orient: 'left',
              grid: { style: { lineDash: [4, 4] } },
              ...(value.yLabel ? { title: { visible: true, text: value.yLabel } } : {}),
            },
          ],
          label: { visible: value.chart === 'bar' },
        };
  const sum = (points: Array<{ value: number }>) =>
    points.reduce((total, point) => total + point.value, 0);
  const first = value.series[0]!.points;
  const top = first.reduce((a, b) => (b.value > a.value ? b : a));
  const total = sum(first);
  const share =
    total > 0 && first.every((point) => point.value >= 0)
      ? ` · ${Math.round((top.value / total) * 100)}%`
      : '';
  const kpi =
    multi || value.chart === 'line'
      ? value.series.slice(0, 3).map((series) => ({
          label: series.label,
          value:
            value.chart === 'line'
              ? `${round(sum(series.points) / series.points.length)}${unit}`
              : `${round(sum(series.points))}${unit}`,
          sub: value.chart === 'line' ? labels.average[locale] : labels.total[locale],
        }))
      : [
          { label: labels.total[locale], value: `${round(total)}${unit}` },
          {
            label: labels.top[locale],
            value: top.label,
            sub: `${round(top.value)}${unit}${share}`,
          },
        ];
  const token = {
    bar: 'sheet-bar_outlined',
    line: 'sheet-line_outlined',
    pie: 'sheet-pie_outlined',
    donut: 'sheet-pie_outlined',
  }[value.chart];
  return {
    theme: { template: 'indigo', token },
    elements: [
      stats(kpi),
      {
        tag: 'chart',
        element_id: 'card_chart',
        aspect_ratio: value.chart === 'line' ? '16:9' : '4:3',
        color_theme: 'brand',
        chart_spec: spec,
      },
    ],
  };
}

function schedule(value: Of<'schedule'>, locale: FeishuLocale) {
  const days: Array<{ day: string; items: Of<'schedule'>['items'] }> = [];
  for (const item of value.items) {
    const day = item.day ?? '';
    if (days.at(-1)?.day !== day) days.push({ day, items: [] });
    days.at(-1)!.items.push(item);
  }
  const clashes = value.items.filter((item) => item.clash).length;
  return {
    theme: { template: 'turquoise', token: 'calendar_colorful' },
    elements: [
      ...(clashes && value.note ? [highlight(`⚠️ **${escape(value.note)}**`)] : []),
      ...days.map(({ day, items }) =>
        block(
          [
            ...(day ? [md(`**📅 ${escape(day)}**`)] : []),
            md(
              items
                .map((item) => {
                  const time = `\`${escape([item.start, item.end].filter(Boolean).join('–'))}\``;
                  if (item.quiet) return grey(`${time}　${escape(item.title)}`);
                  const title = item.clash
                    ? `<font color='red'>**${escape(item.title)}**</font> ${tag(labels.clash[locale], 'red')}`
                    : `**${escape(item.title)}**`;
                  return `${time}　${title}${item.detail ? `\n${grey(escape(item.detail))}` : ''}`;
                })
                .join('\n'),
            ),
          ],
          'turquoise-50',
        ),
      ),
    ],
    hideNote: Boolean(clashes && value.note),
  };
}

function draft(value: Of<'draft'>, locale: FeishuLocale) {
  const [state, color] = drafts[value.status];
  const fields = [
    value.from && [labels.from[locale], value.from],
    [labels.to[locale], value.to.join(', ')],
    value.cc && [labels.cc[locale], value.cc.join(', ')],
    value.attachments && [labels.attachments[locale], `📎 ${value.attachments.join(', ')}`],
  ].filter((field): field is string[] => Array.isArray(field));
  const via = value.via ?? labels.app[locale];
  return {
    theme: {
      template: 'blue',
      token: 'draft_outlined',
      subtitle: [value.via, value.when].filter(Boolean).join(' · ') || undefined,
      tags: [[state[locale], color]] as Array<[string, string]>,
    },
    elements: [
      block(
        [
          md(
            fields.map(([label, field]) => `${grey(escape(label!))}　${escape(field!)}`).join('\n'),
            { text_size: 'notation' },
          ),
        ],
        'grey-50',
      ),
      block(
        [
          ...(value.subject ? [md(`**${escape(value.subject)}**`, { text_size: 'heading' })] : []),
          md(escape(value.body)),
        ],
        'blue-50',
      ),
      ...(value.open
        ? [hr, action(locale === 'zh' ? `在 ${via} 中打开` : `Open in ${via}`, value.open, true)]
        : []),
    ],
    footer: value.status === 'draft' ? `✉️ ${labels.unsent[locale]}` : undefined,
  };
}

function booking(value: Of<'booking'>, locale: FeishuLocale) {
  type Venue = Pick<Of<'booking'>, 'facts' | 'url'>;
  const facts = (venue: Venue) =>
    md(
      venue.facts
        .map((fact) => `${grey(escape(fact.label))}　**${escape(fact.value)}**`)
        .join('\n'),
    );
  const [state, color] = bookings[value.status];
  const rating = value.rating;
  return {
    theme: {
      template:
        value.status === 'confirmed' ? 'green' : value.status === 'cancelled' ? 'red' : 'blue',
      token: 'calendar-done_outlined',
      tags: [[state[locale], color]] as Array<[string, string]>,
    },
    elements: [
      block(
        [md(`**${escape(value.name)}**`, { text_size: 'heading' }), facts(value)],
        value.status === 'confirmed' ? 'green-50' : 'blue-50',
      ),
      ...(rating
        ? [
            highlight(
              `⭐ **${rating.value}** ${grey(
                escape(
                  [
                    `/ ${rating.scale}`,
                    rating.count === undefined
                      ? undefined
                      : `${rating.count.toLocaleString()} ${labels.reviews[locale]}`,
                  ]
                    .filter(Boolean)
                    .join(' · '),
                ),
              )} ${grey(`· [${escape(rating.sourceLabel)}](${href(rating.url)})`)}${
                rating.summary ? `\n${escape(rating.summary)}` : ''
              }`,
            ),
          ]
        : []),
      ...(value.notes
        ? [block(value.notes.map((note) => `📌 ${escape(note)}`).join('\n'), 'grey-50')]
        : []),
      ...(value.alternatives ?? []).map((venue, index) =>
        panel(
          `card_alt_${index}`,
          `${tag(bookings[venue.status][0][locale], bookings[venue.status][1])} **${escape(venue.name)}**`,
          [facts(venue), ...(venue.url ? [action(labels.viewOption[locale], venue.url)] : [])],
        ),
      ),
      ...(value.url ? [hr, action(labels.viewBooking[locale], value.url, true)] : []),
    ],
  };
}

function map(value: Of<'map'>) {
  return {
    theme: { template: 'green', token: 'local_filled' },
    elements: value.places.map((place, index) =>
      tile(
        [
          md(`**${index + 1}. ${escape(place.name)}**`),
          ...(place.description
            ? [md(grey(`📍 ${escape(place.description)}`), { text_size: 'notation' })]
            : []),
        ],
        place.url ?? mapLocationUrl(place),
        index === 0 ? 'green-50' : 'grey-50',
      ),
    ),
  };
}

function diagram(value: Of<'diagram'>) {
  const index = new Map(value.nodes.map((node, position) => [node.id, position]));
  return {
    theme: { template: 'violet', token: 'mindmap_outlined' },
    elements: value.nodes.flatMap((node, position) => {
      const out = value.edges.filter((edge) => edge.from === node.id);
      return [
        block(
          [
            md(`**${position + 1}. ${escape(node.label)}**`),
            ...(node.detail ? [md(grey(escape(node.detail)), { text_size: 'notation' })] : []),
          ],
          position === 0 || !out.length ? 'violet-50' : 'grey-50',
        ),
        ...(out.length
          ? [
              md(
                out
                  .map((edge) => {
                    const target = index.get(edge.to)!;
                    return grey(
                      `　↓ ${edge.label ? `${escape(edge.label)} → ` : ''}${target + 1}. ${escape(value.nodes[target]!.label)}`,
                    );
                  })
                  .join('\n'),
                { text_size: 'notation' },
              ),
            ]
          : []),
      ];
    }),
  };
}

function seats(value: Of<'seats'>, locale: FeishuLocale) {
  const recommended = value.recommended;
  const seat = recommended
    ? value.sections
        .find((section) => section.id === recommended.sectionId)
        ?.rows.flatMap((row) => row.groups.flat())
        .find((entry) => entry?.label === recommended.seatLabel)
    : undefined;
  const symbol = (
    sectionId: string,
    entry: (typeof value.sections)[number]['rows'][number]['groups'][number][number],
  ) =>
    !entry
      ? '　'
      : recommended?.sectionId === sectionId && recommended.seatLabel === entry.label
        ? '⭐'
        : entry.status === 'available'
          ? '🟩'
          : entry.status === 'unavailable'
            ? '⬜'
            : '❔';
  return {
    theme: {
      template: 'turquoise',
      token: 'room_outlined',
      subtitle: [value.flight, value.aircraft].filter(Boolean).join(' · ') || undefined,
    },
    elements: [
      ...(recommended
        ? [
            highlight(
              `⭐ **${labels.recommended[locale]} ${escape(recommended.seatLabel)}**${seat?.note ? `　${escape(seat.note)}` : ''}`,
            ),
          ]
        : []),
      ...value.sections.map((section) =>
        block(
          [
            md(grey(escape([section.name, section.deck].filter(Boolean).join(' · '))), {
              text_size: 'notation',
            }),
            md(
              section.rows
                .map(
                  (row) =>
                    `\`${escape(row.label)}\`　${row.groups
                      .map((group) => group.map((entry) => symbol(section.id, entry)).join(''))
                      .join('　')}`,
                )
                .join('\n'),
              { text_size: 'x-large' },
            ),
          ],
          'grey-50',
        ),
      ),
      md(
        grey(
          `🟩 ${labels.available[locale]}　⬜ ${labels.taken[locale]}　⭐ ${labels.recommended[locale]}`,
        ),
        { text_size: 'notation' },
      ),
    ],
  };
}

function layout(
  value: Presentation,
  locale: FeishuLocale,
): { theme: Theme; elements: Element[]; footer?: string; hideNote?: boolean } | undefined {
  switch (value.type) {
    case 'items':
      return items(value, locale, false);
    case 'flights':
      return items(flightItems(value), locale, true);
    case 'facts':
      return facts(value, locale);
    case 'compare':
      return compare(value, locale);
    case 'chart':
      return chart(value, locale);
    case 'schedule':
      return schedule(value, locale);
    case 'draft':
      return draft(value, locale);
    case 'booking':
      return booking(value, locale);
    case 'map':
      return map(value);
    case 'diagram':
      return diagram(value);
    case 'seats':
      return seats(value, locale);
    default:
      return undefined;
  }
}

function footer(
  value: Presentation,
  locale: FeishuLocale,
  extra: string | undefined,
  hideNote: boolean,
) {
  const note = !hideNote && 'note' in value ? value.note : undefined;
  const lines = [
    extra,
    value.sources.length
      ? `🔗 ${labels.sources[locale]}: ${value.sources
          .map((source) => `[${escape(source.label)}](${href(source.url)})`)
          .join(' · ')}`
      : undefined,
    note || value.asOf ? `ℹ️ ${escape([note, value.asOf].filter(Boolean).join(' · '))}` : undefined,
    '🤖 Nod',
  ].filter(Boolean);
  return md(lines.map((line) => `> ${line}`).join('\n'), { text_size: 'notation' });
}

const maxBytes = 28 * 1024;
const maxComponents = 200;
const maxReply = 3500;

function components(value: unknown): number {
  if (Array.isArray(value)) return value.reduce((total, item) => total + components(item), 0);
  if (!value || typeof value !== 'object') return 0;
  const record = value as Record<string, unknown>;
  return (
    (typeof record.tag === 'string' ? 1 : 0) +
    Object.entries(record).reduce(
      (total, [key, item]) =>
        total + (key === 'chart_spec' || key === 'rows' ? 0 : components(item)),
      0,
    )
  );
}

export function feishuPresentationCard(
  value: Presentation,
  reply: string,
  locale: FeishuLocale,
  actions: Element[] = [],
) {
  if (reply.length > maxReply) return undefined;
  const drawn = layout(value, locale);
  if (!drawn) return undefined;
  const theme = drawn.theme;
  const subtitle = theme.subtitle ?? value.caption;
  const card = {
    schema: '2.0',
    config: {
      update_multi: true,
      summary: { content: value.title },
      ...(theme.wide ? { width_mode: 'fill' } : {}),
    },
    header: {
      title: plain(value.title),
      ...(subtitle ? { subtitle: plain(subtitle) } : {}),
      template: theme.template,
      icon: icon(theme.token),
      ...(theme.tags
        ? {
            text_tag_list: theme.tags.map(([text, color]) => ({
              tag: 'text_tag',
              text: plain(text),
              color,
            })),
          }
        : {}),
      padding: '12px 12px 12px 12px',
    },
    body: {
      direction: 'vertical',
      padding: '12px 16px 16px 16px',
      vertical_spacing: '12px',
      elements: [
        ...(reply.trim() ? [md(reply), hr] : []),
        ...drawn.elements,
        ...actions,
        hr,
        footer(value, locale, drawn.footer, drawn.hideNote ?? false),
      ],
    },
  };
  if (Buffer.byteLength(JSON.stringify(card)) > maxBytes) return undefined;
  if (components(card.body) > maxComponents) return undefined;
  return card;
}
