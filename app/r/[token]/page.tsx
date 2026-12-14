import { RecipientFlow } from "@/components/RecipientFlow";

export default async function RecipientPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return (
    <main className="wrap narrow">
      <RecipientFlow token={token} />
    </main>
  );
}
