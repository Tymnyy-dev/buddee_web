import {connection} from 'next/server';

import {HomeScreen} from '@/features/home/screens/home/home-screen';
import {isBackendAvailable} from '@/shared/api/backend-health';

/** Renders the home page with a fresh backend status. */
export default async function HomePage() {
  await connection();
  const backendAvailable = await isBackendAvailable();
  return <HomeScreen backendAvailable={backendAvailable} />;
}
