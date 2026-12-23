import «history-diff.types»

/-! Ghost projections for `diffTokens`: the `before` side keeps `equal` + `delete`
tokens, the `after` side keeps `equal` + `insert` tokens. -/

def beforeSide (ts : Array DiffToken) : Array String :=
  ts.filterMap fun t => if t.op = .insert then none else some t.text

def afterSide (ts : Array DiffToken) : Array String :=
  ts.filterMap fun t => if t.op = .delete then none else some t.text

@[simp, grind =] theorem beforeSide_empty : beforeSide #[] = #[] := rfl
@[simp, grind =] theorem afterSide_empty : afterSide #[] = #[] := rfl

@[simp, grind =] theorem beforeSide_push (ts : Array DiffToken) (t : DiffToken) :
    beforeSide (ts.push t) =
      if t.op = .insert then beforeSide ts else (beforeSide ts).push t.text := by
  unfold beforeSide; split <;> simp_all

@[simp, grind =] theorem afterSide_push (ts : Array DiffToken) (t : DiffToken) :
    afterSide (ts.push t) =
      if t.op = .delete then afterSide ts else (afterSide ts).push t.text := by
  unfold afterSide; split <;> simp_all

@[grind =] theorem extract_zero_succ (a : Array String) (i : Nat) (h : i < a.size) :
    a.extract 0 (i + 1) = (a.extract 0 i).push a[i]! := by
  ext k hk₁ hk₂ <;> simp_all

@[grind =] theorem extract_zero_size (a : Array String) : a.extract 0 a.size = a := by simp
