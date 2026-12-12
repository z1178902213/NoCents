import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Check, ChevronRight, Search, X } from 'lucide-react';
import { accountIcons, resolveAccountIcon } from '../utils/accountIcons';
import { AccountIcon } from './AccountIcon';
import { IconButton, Sheet } from './ui';

type Props = {
  account: { icon: string; name: string; type: string };
  onChange: (icon: string) => void;
};

// Seven columns of 32px icons at 3x density. Use IDs so filtering, reordering
// and adding an uncached option cannot display the wrong bank's mark.
const cells = [
  'wechat', 'alipay', 'unionpay', 'applepay', 'paypal', 'googlepay', 'meituan',
  'tiktok', 'taobao', 'yuebao', 'huabei', 'baitiao', 'icbc', 'abchina',
  'boc', 'ccb', 'bankcomm', 'psbc', 'rcc', 'cmbchina', 'cncb',
  'spd', 'pingan', 'hsbc', 'qilu', 'bank', 'credit', 'visa',
  'mastercard', 'americanexpress', 'jcb', 'transit', 'gift', 'meal', 'cash',
  'wallet', 'gold', 'savings', 'redpacket', 'asset',
];
const gridImage = '/chooser-icons.png';

function GridIcon({ id }: { id: string }) {
  const index = cells.indexOf(id);
  if (index < 0) return <AccountIcon id={id} size={32} />;
  return <i className="account-icon" aria-hidden style={{
    width: 32, height: 32, backgroundImage: `url(${gridImage})`, backgroundSize: '224px 192px',
    backgroundPosition: `${-(index % 7) * 32}px ${-Math.floor(index / 7) * 32}px`,
  }} />;
}

export function AccountIconPicker({ account, onChange }: Props) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const image = new Image();
    image.src = gridImage;
    void image.decode().catch(() => {});
  }, []);
  const selected = accountIcons.find(icon => icon.id === account.icon);
  return (
    <>
      <button type="button" className="account-icon-trigger" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <AccountIcon id={resolveAccountIcon(account)} size={36} />
        账户图标
        <span className="account-icon-choice">{selected?.name ?? '自动匹配'}</span>
        <ChevronRight size={16} aria-hidden />
      </button>
      {open && <IconChooser account={account} onClose={() => setOpen(false)} onChange={icon => {
        onChange(icon);
        setOpen(false);
      }} />}
    </>
  );
}

function IconChooser({ account, onChange, onClose }: Props & { onClose: () => void }) {
  const [query, setQuery] = useState('');
  const searchBar = useRef<HTMLDivElement>(null);
  const previousSearch = useRef('');
  const search = query.trim().toLowerCase();
  useLayoutEffect(() => {
    if (previousSearch.current === search) return;
    previousSearch.current = search;
    searchBar.current?.closest('.sheet-body')?.scrollTo(0, 0);
  }, [search]);
  const groups = new Map<string, (typeof accountIcons)[number][]>();
  for (const icon of accountIcons) {
    if (search && ![icon.name, icon.id, icon.group, ...(icon.aliases ?? [])].some(value => value.toLowerCase().includes(search))) continue;
    if (!groups.has(icon.group)) groups.set(icon.group, []);
    groups.get(icon.group)?.push(icon);
  }
  return (
    <Sheet open title="选择账户图标" className="account-icon-sheet" onClose={onClose}>
      <div ref={searchBar} className="ro-search-input account-icon-search">
        <Search size={17} aria-hidden />
        <input value={query} placeholder="搜索图标" aria-label="搜索账户图标" onChange={event => setQuery(event.target.value)} />
        {query && <IconButton label="清空搜索" onClick={() => setQuery('')}><X size={17} /></IconButton>}
      </div>
      {!search && <button type="button" className="account-icon-trigger" aria-pressed={!account.icon} onClick={() => onChange('')}>
        <AccountIcon id={resolveAccountIcon({ ...account, icon: '' })} size={32} />
        自动匹配
        {!account.icon && <Check size={18} aria-hidden />}
      </button>}
      {Array.from(groups, ([group, icons]) => (
        <section key={group} className="account-icon-section">
          <h3>{group}</h3>
          <div className="account-icon-grid">
            {icons.map(icon => (
              <button key={icon.id} type="button" aria-pressed={account.icon === icon.id} onClick={() => onChange(icon.id)}>
                <GridIcon id={icon.id} />
                {icon.name}
              </button>
            ))}
          </div>
        </section>
      ))}
      {!groups.size && <p className="account-icon-empty" role="status">没有匹配的图标</p>}
    </Sheet>
  );
}
