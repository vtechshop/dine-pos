import React, { useEffect, useState } from 'react';
import { Image } from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import { applyCloudinaryTransform } from '../utils/cloudinary';

interface Props {
  icon?: string;
  image?: string;
  /** Icon size. */
  size: number;
  color: string;
  /** Photo width and height; defaults to the icon size. */
  photoSize?: number;
  fallback?: string;
}

/** A category's photo when it has one; otherwise (or when the photo fails to load) its icon. */
const CategoryIcon: React.FC<Props> = ({ icon, image, size, color, photoSize = size, fallback = 'restaurant-menu' }) => {
  const [failed, setFailed] = useState(false);
  useEffect(() => { setFailed(false); }, [image]);

  const uri = applyCloudinaryTransform(image, 160, 160);
  if (uri && !failed) {
    return (
      <Image
        source={{ uri }}
        style={{ width: photoSize, height: photoSize, borderRadius: Math.min(8, photoSize / 4) }}
        resizeMode="cover"
        onError={() => setFailed(true)}
      />
    );
  }
  const name = icon && /^[a-z0-9-_]+$/.test(icon) ? icon : fallback;
  return <MaterialIcons name={name as any} size={size} color={color} />;
};

export default CategoryIcon;
