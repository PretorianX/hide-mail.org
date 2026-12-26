import React, { useEffect, useState } from 'react';
import { useLocation } from 'react-router';
import { firstPathSegment, isFinPilotPath } from './pathGate';
import FinPilotApp from './FinPilotApp';

const PUBLIC_SEGMENTS = new Set([
  'privacy-policy',
  'terms-of-service',
  'about-us',
  'contact-us',
  'blog',
  'pro',
  'grade',
  'sender',
  'reports',
  'bounces',
  'complaints',
  'tls',
  'developers',
  'api-docs',
  'mcp',
  'admin',
]);

function isPublicPath(pathname) {
  const segment = firstPathSegment(pathname);
  return !segment || PUBLIC_SEGMENTS.has(segment);
}

export default function FinPilotGate({ children }) {
  const location = useLocation();
  const publicPath = isPublicPath(location.pathname);
  const [allowed, setAllowed] = useState(publicPath ? false : null);

  useEffect(() => {
    if (isPublicPath(location.pathname)) {
      setAllowed(false);
      return undefined;
    }
    let cancelled = false;
    isFinPilotPath(location.pathname).then((match) => {
      if (!cancelled) {
        setAllowed(match);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [location.pathname]);

  if (allowed === null) {
    return null;
  }
  if (allowed) {
    return <FinPilotApp />;
  }
  return children;
}
