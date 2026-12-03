'use client';

import {useEffect} from 'react';

import {preloadVoiceModels} from '@/features/voice/preload';

/** Starts downloading the speech models as soon as the page opens. */
export function VoicePreloader() {
  useEffect(() => {
    // Let the page render first; the models are large.
    const timer = setTimeout(() => preloadVoiceModels(), 0);
    return () => clearTimeout(timer);
  }, []);
  return null;
}
