import { AuthLayout } from '../../auth-layout';

export const metadata = { title: 'Taskly Login Preview' };

export default function DemoLoginPage() {
  return <AuthLayout>
    <h1>Sign in to Taskly</h1>
    <p className="muted">This is a login preview. Continue to try the sample board.</p>
    <div className="action-form">
      <label>Email<input type="email" value="reviewer@example.test" readOnly /></label>
      <label>Password<input type="password" value="demo-preview" readOnly /></label>
      <a className="primary" href="/demo">Continue to demo</a>
    </div>
  </AuthLayout>;
}
