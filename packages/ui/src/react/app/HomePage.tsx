import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import cro from '../../assets/cro.webp';
import { catalogueQuery, userQuery } from './api';
import { ExperimentCards } from './Experiments';

export function HomePage() {
  const { data: user } = useQuery(userQuery);
  const { data: catalogue } = useQuery(catalogueQuery);
  return <>
    <a className="app-skip-link" href="#home-content">Skip to main content</a>
    <header className="app-header">
      <nav aria-label="Main navigation" className="app-nav">
        <Link className="app-brand" to="/">Microwave virtual lab</Link>
        <div className="app-nav-pages">
          <Link to="/" aria-current="page">Home</Link>
          <Link to="/experiments">Experiments</Link>
          {user && <Link to="/runs">Run history</Link>}
        </div>
        {!user && <div className="app-account">
          <Link className="app-button" to="/login">Sign in</Link>
          <Link className="app-button app-button-primary" to="/register">Register</Link>
        </div>}
      </nav>
    </header>
    <main id="home-content" className="app-page app-home" tabIndex={-1}>
      <section className="app-home-hero" aria-labelledby="home-title">
        <div className="app-home-intro">
          <h1 id="home-title">Microwave Engineering Virtual Lab</h1>
          <p>Assemble a microwave bench, tune the instruments, and turn live measurements into results you can save and review.</p>
          <div className="app-home-actions">
            <Link className="app-button app-button-primary" to="/experiments">Explore experiments</Link>
            {!user && <Link className="app-button" to="/register">Create a student account</Link>}
          </div>
        </div>
        <figure className="app-home-instrument">
          <img src={cro} width="324" height="172" alt="Analog oscilloscope with a green graticule and rotary controls" />
          <figcaption>Oscilloscope used in the virtual bench</figcaption>
        </figure>
      </section>
      {!!catalogue?.items.length && <section className="app-home-catalogue" aria-labelledby="home-experiments">
        <h2 id="home-experiments">Experiment catalogue</h2>
        <ExperimentCards items={catalogue.items} titleTag="h3" />
      </section>}
    </main>
  </>;
}
