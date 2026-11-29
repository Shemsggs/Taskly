import { Taskly } from './taskly';
import { PortfolioDemo } from './portfolio-demo';
import { portfolioMode } from '../portfolio-mode';

export default function Home() {
  return portfolioMode ? <PortfolioDemo /> : <Taskly />;
}
