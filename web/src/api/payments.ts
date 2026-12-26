import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import type { PaymentDraft } from '../utils/paymentDraft';

export interface PaymentStatus {
  enabled: boolean;
  display: boolean;
  access: boolean;
  connected: boolean;
  drafts: PaymentDraft[];
}

export interface PaymentOpen { id: string; ai: boolean }

interface PaymentBridge {
  status(): Promise<PaymentStatus>;
  setEnabled(options: { enabled: boolean }): Promise<PaymentStatus>;
  openAccess(): Promise<void>;
  sample(): Promise<void>;
  take(): Promise<Partial<PaymentOpen>>;
  finish(options: { id: string }): Promise<void>;
  addListener(name: 'open', handler: () => void): Promise<PluginListenerHandle>;
}

export const payments = registerPlugin<PaymentBridge>('PaymentDrafts');
export const supportsPayments = () => Capacitor.getPlatform() === 'android' && Capacitor.isNativePlatform();
