import React from 'react'

// New uploads have predictable variants. Media selection does not pretend that
// small original images or portrait images have a particular intrinsic width.
export default function ResponsiveImage({ src, thumbnail = false, ...props }) {
  const generated = /^(?:\/uploads\/|https?:\/\/[^/]+\/uploads\/)[a-z0-9]+-[a-f0-9]+-lg\.webp$/.test(src || '')
  const variant = size => src.replace('-lg.webp', '-' + size + '.webp')
  const image = <img loading='lazy' decoding='async' {...props} src={generated && thumbnail ? variant('sm') : src} />
  if (!generated || thumbnail) return image
  return <picture>
    <source media='(max-width: 480px)' srcSet={variant('sm')} />
    <source media='(max-width: 900px)' srcSet={variant('md')} />
    {image}
  </picture>
}
