
import React from 'react';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ResourceCategory, RESOURCE_CATEGORIES } from '@/types/eduSafeTypes';

interface CategoryFilterProps {
  selectedCategory: ResourceCategory | 'all';
  onSelectCategory: (category: ResourceCategory | 'all') => void;
}

// Derived from RESOURCE_CATEGORIES so every category available in the
// Upload Resource form also appears here, including any added later.
const categories: Array<{ value: ResourceCategory | 'all'; label: string }> = [
  { value: 'all', label: 'All' },
  ...RESOURCE_CATEGORIES,
];

const CategoryFilter: React.FC<CategoryFilterProps> = ({ selectedCategory, onSelectCategory }) => {
  return (
    <Tabs
      value={selectedCategory}
      onValueChange={(value) => onSelectCategory(value as ResourceCategory | 'all')}
      className="w-full"
    >
      <TabsList className="grid grid-cols-3 md:grid-cols-7 w-full">
        {categories.map(({ value, label }) => (
          <TabsTrigger
            key={value}
            value={value}
          >
            {label}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  );
};

export default CategoryFilter;
