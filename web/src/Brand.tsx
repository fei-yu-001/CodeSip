export default function Brand({ small = false }: { small?: boolean }) {
  return (
    <div className={`brand ${small ? 'small' : ''}`}>
      <img src="/icon.svg" alt="" />
      <div>
        CodeSip<span>饭后溜溜码</span>
      </div>
    </div>
  );
}
