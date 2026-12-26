// The RentWatch logo (the two-line "Rent watch" wordmark), used as the brand mark on every surface.
// Bundled as a data URL (esbuild loader), so it works on every host and in the self-contained preview.
import logo from './rentwatch-logo.png';

export const LOGO_SRC = logo;
// height in px; the width follows the logo's proportions. Pass label="" when a visible name sits beside it.
export const Logo = ({ height = 32, label = 'RentWatch', className = '' }) => (
  <img src={logo} alt={label} height={height} className={'rw-logo ' + className} style={{ height, width: 'auto', display: 'block' }} />
);
