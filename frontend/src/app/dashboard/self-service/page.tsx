import { redirect } from 'next/navigation';

export default function SelfServicePage() {
  redirect('/dashboard/my-activity');
}
