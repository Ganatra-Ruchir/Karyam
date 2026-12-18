"use client";

import { useEffect, useState } from 'react';
import {
  Bar, BarChart, CartesianGrid, Cell, Legend, Line, LineChart, Pie, PieChart,
  ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Loader2 } from 'lucide-react';
import api from '@/lib/api/client';

/**
 * Organisation-wide visual analytics for the setup screen: department
 * distribution, gender ratio, headcount growth and team distribution.
 *
 * Figures are aggregated server-side over active team members; this component only
 * renders them.
 */

interface Slice {
  name: string;
  value: number;
}

interface GrowthPoint {
  month: string;
  hires: number;
  headcount: number;
}

interface OrganizationAnalyticsData {
  headcount: number;
  byDepartment: Slice[];
  byGender: Slice[];
  growth: GrowthPoint[];
  byTeam: Array<{ managerId: string; name: string; value: number }>;
}

/**
 * Categorical palette. Fixed hex rather than CSS variables because Recharts
 * writes these straight into SVG `fill`, where `var(--x)` does not resolve.
 * Chosen to stay legible on both light and dark backgrounds.
 */
const CATEGORY_COLORS = [
  '#3b82f6', '#10b981', '#f59e0b', '#8b5cf6', '#ef4444',
  '#06b6d4', '#ec4899', '#84cc16', '#f97316', '#6366f1',
];

/** Gender keys are stored values; render them readably without inventing data. */
const GENDER_LABELS: Record<string, string> = {
  male: 'Male',
  female: 'Female',
  other: 'Other',
  prefer_not_to_say: 'Prefer not to say',
  not_specified: 'Not recorded',
};

const monthLabel = (key: string): string => {
  const [year, month] = key.split('-').map(Number);
  if (!year || !month) return key;
  return new Date(year, month - 1, 1).toLocaleDateString(undefined, {
    month: 'short',
    year: '2-digit',
  });
};

export default function OrganizationAnalytics() {
  const [data, setData] = useState<OrganizationAnalyticsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .get('/team-members/organization-analytics')
      .then((response) => {
        if (!cancelled) setData(response.data?.data ?? null);
      })
      .catch(() => {
        if (!cancelled) setError('Could not load organisation analytics');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (loading) {
    return (
      <div className="flex justify-center py-12">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (error || !data) {
    return (
      <Card>
        <CardContent className="py-10 text-center text-muted-foreground">
          {error ?? 'No analytics available'}
        </CardContent>
      </Card>
    );
  }

  const genderData = data.byGender.map((g) => ({
    ...g,
    name: GENDER_LABELS[g.name] ?? g.name,
  }));

  const growthData = data.growth.map((g) => ({ ...g, label: monthLabel(g.month) }));

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="flex items-baseline gap-3 py-4">
          <span className="text-3xl font-bold">{data.headcount}</span>
          <span className="text-sm text-muted-foreground">active team members</span>
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Department Distribution</CardTitle>
            <CardDescription>Active team members per department</CardDescription>
          </CardHeader>
          <CardContent>
            {data.byDepartment.length === 0 ? (
              <p className="py-10 text-center text-sm text-muted-foreground">No data</p>
            ) : (
              <ResponsiveContainer width="100%" height={300}>
                <BarChart data={data.byDepartment}>
                  <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.3} />
                  <XAxis dataKey="name" tick={{ fontSize: 12 }} interval={0} angle={-20} textAnchor="end" height={60} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 12 }} />
                  <Tooltip />
                  <Bar dataKey="value" name="Team members" radius={[4, 4, 0, 0]}>
                    {data.byDepartment.map((entry, index) => (
                      <Cell key={entry.name} fill={CATEGORY_COLORS[index % CATEGORY_COLORS.length]} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Gender Ratio</CardTitle>
            <CardDescription>Active team members by recorded gender</CardDescription>
          </CardHeader>
          <CardContent>
            {genderData.length === 0 ? (
              <p className="py-10 text-center text-sm text-muted-foreground">No data</p>
            ) : (
              <ResponsiveContainer width="100%" height={300}>
                <PieChart>
                  <Pie
                    data={genderData}
                    cx="50%"
                    cy="50%"
                    labelLine={false}
                    label={({ name, value }) => `${name}: ${value}`}
                    outerRadius={90}
                    dataKey="value"
                  >
                    {genderData.map((entry, index) => (
                      <Cell key={entry.name} fill={CATEGORY_COLORS[index % CATEGORY_COLORS.length]} />
                    ))}
                  </Pie>
                  <Tooltip />
                </PieChart>
              </ResponsiveContainer>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Team Member Growth</CardTitle>
            <CardDescription>Headcount and new joiners over the last 12 months</CardDescription>
          </CardHeader>
          <CardContent>
            <ResponsiveContainer width="100%" height={300}>
              <LineChart data={growthData}>
                <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.3} />
                <XAxis dataKey="label" tick={{ fontSize: 12 }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 12 }} />
                <Tooltip />
                <Legend />
                <Line
                  type="monotone"
                  dataKey="headcount"
                  name="Headcount"
                  stroke={CATEGORY_COLORS[0]}
                  strokeWidth={2}
                  dot={false}
                />
                <Line
                  type="monotone"
                  dataKey="hires"
                  name="New joiners"
                  stroke={CATEGORY_COLORS[1]}
                  strokeWidth={2}
                  dot={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Team Distribution</CardTitle>
            <CardDescription>Direct reports per manager</CardDescription>
          </CardHeader>
          <CardContent>
            {data.byTeam.length === 0 ? (
              <p className="py-10 text-center text-sm text-muted-foreground">
                No reporting lines recorded
              </p>
            ) : (
              <ResponsiveContainer width="100%" height={300}>
                <BarChart data={data.byTeam} layout="vertical">
                  <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.3} />
                  <XAxis type="number" allowDecimals={false} tick={{ fontSize: 12 }} />
                  <YAxis type="category" dataKey="name" width={130} tick={{ fontSize: 12 }} />
                  <Tooltip />
                  <Bar dataKey="value" name="Direct reports" radius={[0, 4, 4, 0]}>
                    {data.byTeam.map((entry, index) => (
                      <Cell key={entry.managerId} fill={CATEGORY_COLORS[index % CATEGORY_COLORS.length]} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
