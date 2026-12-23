import { FeaturePlaceholder } from '../components/FeaturePlaceholder';

/** Stand-in page module for routes whose owning item (M2i.3, M2i.4) has not built its page yet. */
export default function ComingSoonPage() {
  return <FeaturePlaceholder titleKey="shell.placeholder.title" />;
}
