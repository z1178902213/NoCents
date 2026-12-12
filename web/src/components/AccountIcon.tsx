import {
  Banknote, BusFront, Coins, CreditCard, Flower2, Gift, Landmark, Layers3,
  Mail, PiggyBank, ReceiptText, Utensils, Vault, Wallet, type LucideIcon,
} from 'lucide-react';
import marks from '../assets/account-marks.json';
import '../styles/account-icon.css';

const brandColors: Record<keyof typeof marks, string> = {
  wechat: '#08ad52', alipay: '#147af4', unionpay: '#007c86',
  applepay: '#18181a', paypal: '#114592', googlepay: '#3f4958',
  meituan: '#ac7900', tiktok: '#18181a', taobao: '#e65419',
  icbc: '#cc1629', abchina: '#008678', boc: '#ae142f', ccb: '#0758a4',
  bankcomm: '#154b96', psbc: '#087745', cmbchina: '#c71832',
  cncb: '#bd1425', spd: '#163f81', pingan: '#de5a11', hsbc: '#d31627',
  qilu: '#126da5', rcc: '#008746', visa: '#1b3194', mastercard: '#d83f27',
  americanexpress: '#1170b9', jcb: '#147754',
};

const symbols: Record<string, [LucideIcon, string]> = {
  bank: [Landmark, '#426496'], credit: [CreditCard, '#52566a'],
  cash: [Banknote, '#328362'], wallet: [Wallet, '#985737'],
  gold: [Layers3, '#af7514'], asset: [Vault, '#515662'],
  savings: [PiggyBank, '#c0556c'], redpacket: [Mail, '#d33737'],
  huabei: [Flower2, '#168de0'], yuebao: [Coins, '#d84934'],
  baitiao: [ReceiptText, '#ce3434'], transit: [BusFront, '#117f85'],
  meal: [Utensils, '#bf602e'], gift: [Gift, '#96537c'],
};

export function AccountIcon({ id, size = 32 }: { id: string; size?: number }) {
  const brand = Object.hasOwn(marks, id) ? id as keyof typeof marks : null;
  const [Icon, tint] = Object.hasOwn(symbols, id) ? symbols[id] : symbols.asset;
  const color = brand ? brandColors[brand] : tint;
  const inner = Math.round(size * 0.65);
  return (
    <i className="account-icon" aria-hidden="true" style={{ width: size, height: size, backgroundColor: `${color}14` }}>
      {brand ? (
        <svg width={inner} height={inner} viewBox={marks[brand].viewBox} fill={color}>
          <path d={marks[brand].path} />
          {brand === 'rcc' && <path fill="#dc2926" d={marks.rcc.accentPath} />}
        </svg>
      ) : (
        <Icon size={inner} strokeWidth={1.85} style={{ color }} />
      )}
    </i>
  );
}
