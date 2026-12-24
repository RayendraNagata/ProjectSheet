import { RootLaunch } from '@/components/layout/sidebar/root-launch';
import { getWorkspaceTree } from '@/lib/db/repositories/workspace-repo';

export const dynamic = 'force-dynamic';

export default function HomePage() {
  const tree = getWorkspaceTree();
  return <RootLaunch tree={tree} />;
}
