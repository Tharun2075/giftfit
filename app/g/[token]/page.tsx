import { GiftWatch } from "@/components/GiftWatch";

export default async function GiverPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return (
    <main className="wrap narrow">
      <GiftWatch token={token} />
    </main>
  );
}
