export type MediaMode = 'image' | 'video';
export type TemplateCategory =
  'all' | 'cinematic' | 'fashion' | 'festival' | 'couple' | 'video';

export interface VikasTemplate {
  id: string;
  title: string;
  description: string;
  category: Exclude<TemplateCategory, 'all'>;
  mediaType: MediaMode;
  artwork: number;
  prompt: string;
  tag?: string;
}

export interface StudioSelection {
  /** The visitor picked this template, so a saved draft must not replace it. */
  picked?: boolean;
  mode: MediaMode;
  templateId?: string;
  prompt?: string;
  revision: number;
}

export interface GenerationCapabilities {
  configured: boolean;
  imageCredits: number;
  videoCredits: number;
  freeImageWaitSeconds: number;
}

export interface GenerationAccess {
  paidCredits: number;
  videoPaidCredits: number;
  freeImageAvailable: boolean;
  trialPaused: boolean;
}

export interface GenerationResult {
  id: string;
  status: 'pending' | 'processing' | 'success' | 'failed' | 'canceled';
  mediaType: MediaMode;
  prompt: string;
  freeImage?: boolean;
  delivery?: {
    availableAt: string;
    remainingSeconds: number;
    waiting: boolean;
    priority: boolean;
  };
  url?: string;
  error?: string;
  createdAt: string;
}
